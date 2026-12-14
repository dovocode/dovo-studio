import { useCallback, useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import type {
  BotAutonomyPolicy,
  BotCalibrationScorecard,
  BotTierConfig,
  BotTrustPromotionCandidate,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useTheme } from '../ui/theme'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'

type BotIntelOverview = {
  signalGate: { quietSkips: number; wakesAllowed: number; lastCheckedAt?: string }
  tierConfig: BotTierConfig
  autonomy: {
    policies: BotAutonomyPolicy[]
    promotionCandidates: BotTrustPromotionCandidate[]
  }
  scorecard: BotCalibrationScorecard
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

export function BotIntelligenceCard({ botId }: { botId: string }) {
  const { connected, callEffect, smartBotsSupported, agents } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      connected: runtime.connected,
      callEffect: runtime.callEffect,
      smartBotsSupported: !!runtime.snapshot?.smartBotsSupported,
      agents: runtime.snapshot?.workspace.agents,
    }),
  )
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [overview, setOverview] = useState<BotIntelOverview | null>(null)
  const [simulation, setSimulation] = useState<SimulationResponse | null>(null)

  const loadOverview = useCallback(async () => {
    if (!connected || !smartBotsSupported) return
    try {
      const res = (await runClientEffect(
        callEffect('/api/bot-intel/overview', { botId }, Schema.Unknown),
      )) as BotIntelOverview
      setOverview(res)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    }
  }, [connected, smartBotsSupported, callEffect, botId])

  useEffect(() => {
    if (open) void loadOverview()
  }, [open, loadOverview])

  if (!smartBotsSupported) return null

  const toggleLabel = open
    ? 'Bot intelligence & guardrails · Hide'
    : 'Bot intelligence & guardrails'
  const scoutLabel = 'Scout model (triage)'
  const closerLabel = 'Closer model (fix/PR)'
  const defaultAgentLabel = 'Use Bot default'
  const simulateLabel = 'Simulate last 24h (dry-run)'
  const archiveQuietLabel = 'Archive quiet runs'
  const promoteLabel = 'Promote'

  const agentItems = [
    { id: '__default__', name: defaultAgentLabel },
    ...(agents ?? []).map((a) => ({ id: a.id, name: `${a.name} · ${a.model}` })),
  ]

  const runAction = async (fn: () => Promise<string>) => {
    if (!connected || busy) return
    setBusy(true)
    setStatus('')
    try {
      const msg = await fn()
      setStatus(msg)
      await loadOverview()
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <Action secondary label={toggleLabel} onPress={() => setOpen((prev) => !prev)} />
      {open && (
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 12,
            padding: 12,
            gap: 10,
          }}
        >
          {overview && (
            <>
              <Text style={{ fontSize: 12, color: colors.text }}>
                {`Signal gate: ${overview.signalGate.quietSkips} quiet skips (0 tokens) · ${overview.signalGate.wakesAllowed} wakes`}
              </Text>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {`Calibration: ${Math.round(overview.scorecard.acceptanceRate * 100)}% accepted · $${overview.scorecard.totalCostUsd.toFixed(2)} spent${overview.scorecard.autoThrottleRecommended ? ' · throttle suggested' : ''}`}
              </Text>
              {overview.quietRollup.quietCount > 0 && (
                <Action
                  secondary
                  label={`${archiveQuietLabel} (${overview.quietRollup.quietCount})`}
                  disabled={!connected || busy}
                  onPress={() =>
                    void runAction(async () => {
                      const res = (await runClientEffect(
                        callEffect(
                          '/api/bot-intel/thread/rollup-quiet',
                          { botId, archiveQuiet: true },
                          Schema.Unknown,
                        ),
                      )) as { archivedCount?: number }
                      return `Archived ${res.archivedCount ?? 0} quiet bot runs.`
                    })
                  }
                />
              )}

              <Choice
                label={scoutLabel}
                value={overview.tierConfig.scoutAgentId || '__default__'}
                disabled={!connected || busy}
                items={agentItems}
                onChange={(id) =>
                  void runAction(async () => {
                    await runClientEffect(
                      callEffect(
                        '/api/bot-intel/tier/set',
                        { botId, scoutAgentId: id === '__default__' ? '' : id },
                        Schema.Unknown,
                      ),
                    )
                    return 'Updated Scout model.'
                  })
                }
              />

              <Choice
                label={closerLabel}
                value={overview.tierConfig.closerAgentId || '__default__'}
                disabled={!connected || busy}
                items={agentItems}
                onChange={(id) =>
                  void runAction(async () => {
                    await runClientEffect(
                      callEffect(
                        '/api/bot-intel/tier/set',
                        { botId, closerAgentId: id === '__default__' ? '' : id },
                        Schema.Unknown,
                      ),
                    )
                    return 'Updated Closer model.'
                  })
                }
              />

              {overview.autonomy.policies.length > 0 && (
                <View style={{ gap: 6 }}>
                  {overview.autonomy.policies.map((policy) => {
                    const promo = overview.autonomy.promotionCandidates.find(
                      (c) => c.actionKind === policy.actionKind,
                    )
                    const rowText = `${policy.actionKind}: ${policy.level} (${policy.consecutiveApprovals} streak)`
                    return (
                      <View
                        key={policy.actionKind}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <Text style={{ fontSize: 12, color: colors.text, flex: 1 }}>{rowText}</Text>
                        {promo && (
                          <Pressable
                            disabled={!connected || busy}
                            onPress={() =>
                              void runAction(async () => {
                                await runClientEffect(
                                  callEffect(
                                    '/api/bot-intel/autonomy/set',
                                    {
                                      botId,
                                      actionKind: policy.actionKind,
                                      level: promo.recommendedLevel,
                                    },
                                    Schema.Unknown,
                                  ),
                                )
                                return `Promoted ${policy.actionKind} to ${promo.recommendedLevel}.`
                              })
                            }
                            style={{
                              borderWidth: 1,
                              borderColor: colors.accent,
                              borderRadius: 8,
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.accent }}>
                              {`${promoteLabel} → ${promo.recommendedLevel}`}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )
                  })}
                </View>
              )}
            </>
          )}

          <Action
            secondary
            label={simulateLabel}
            disabled={!connected || busy}
            onPress={() =>
              void runAction(async () => {
                const res = (await runClientEffect(
                  callEffect('/api/bot-intel/simulate-24h', { botId }, Schema.Unknown),
                )) as SimulationResponse
                setSimulation(res)
                return `Dry-run: ${res.wouldWake} wakes, ${res.quietPollsSkipped} quiet skips.`
              })
            }
          />

          {simulation && (
            <Text style={{ fontSize: 11, color: colors.muted }}>
              {`24h simulation: ${simulation.wouldWake} wakes / ${simulation.quietPollsSkipped} skips · est. $${simulation.estimatedCostUsd.toFixed(3)}`}
            </Text>
          )}

          {!!status && <Text style={{ fontSize: 11, color: colors.muted }}>{status}</Text>}
        </View>
      )}
    </View>
  )
}
