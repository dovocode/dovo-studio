import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import {
  modelScorecardResponseSchema as scorecardResponseSchema,
  type ScorecardViewRow as ScorecardRow,
  formatScorecardCost,
  formatScorecardVerification,
  supportsModelScorecardEvidence,
  summarizeScorecardRecommendation as summarizeRecommendation,
} from '@dovo/studio-core/model-scorecard-view'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { IconButton } from '../../ui/controls/icon-button'
import { useTheme } from '../../ui/theme'

export default function FrontierLabsScreen() {
  const uiText = useInterfaceText()
  const { connected, call, snapshot } = useRuntime()
  const { colors, styles } = useTheme()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rows, setRows] = useState<ScorecardRow[]>([])
  const [selectedRepositoryId, setSelectedRepositoryId] = useState<string | undefined>(undefined)
  const requestSeq = useRef(0)

  const evidenceSupported = supportsModelScorecardEvidence(snapshot)
  const repositories = useMemo(
    () => (snapshot?.workspace.repositories ?? []).filter((repo) => !repo.kind && !repo.archived),
    [snapshot?.workspace.repositories],
  )

  useEffect(() => {
    if (selectedRepositoryId && !repositories.some((repo) => repo.id === selectedRepositoryId)) {
      setSelectedRepositoryId(undefined)
    }
  }, [repositories, selectedRepositoryId])

  const loadScorecard = useCallback(async () => {
    const reqId = ++requestSeq.current
    setRows([])
    if (!connected) {
      setBusy(false)
      return
    }
    const query = selectedRepositoryId
      ? `?repositoryId=${encodeURIComponent(selectedRepositoryId)}`
      : ''
    setBusy(true)
    setError('')
    try {
      const result = await call(
        `/api/analytics/model-scorecard${query}`,
        undefined,
        scorecardResponseSchema,
        'GET',
      )
      if (requestSeq.current !== reqId) return
      setRows(result.scorecard)
    } catch (cause: unknown) {
      if (requestSeq.current !== reqId) return
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (requestSeq.current === reqId) setBusy(false)
    }
  }, [call, connected, selectedRepositoryId])

  useEffect(() => {
    void loadScorecard()
  }, [loadScorecard])

  const recommendation = useMemo(
    () => summarizeRecommendation(rows, evidenceSupported, uiText),
    [rows, evidenceSupported, uiText],
  )

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          paddingTop: 16,
          gap: 12,
        }}
      >
        <Text
          accessibilityRole="header"
          style={[styles.title, { fontSize: 20, flex: 1, minWidth: 0 }]}
        >
          {uiText('Frontier Labs')}
        </Text>
        <IconButton
          label={uiText('Close')}
          icon="close"
          variant="bordered"
          onPress={() => router.back()}
        />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        {!connected ? (
          <View style={[styles.card, { gap: 8 }]}>
            <Text style={styles.muted}>
              {uiText('Connect a computer to see recorded usage and account limits.')}
            </Text>
          </View>
        ) : (
          <View style={[styles.card, { gap: 10 }]}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Model scorecard')}</Text>
              <Action
                label={busy ? uiText('Loading…') : uiText('Refresh')}
                secondary
                disabled={busy}
                onPress={() => void loadScorecard()}
              />
            </View>

            {repositories.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: !selectedRepositoryId }}
                  onPress={() => setSelectedRepositoryId(undefined)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: !selectedRepositoryId ? colors.accent : colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: !selectedRepositoryId ? '600' : '400',
                      color: !selectedRepositoryId ? colors.accent : colors.muted,
                    }}
                  >
                    {uiText('All projects')}
                  </Text>
                </Pressable>
                {repositories.map((repo) => {
                  const selected = selectedRepositoryId === repo.id
                  return (
                    <Pressable
                      key={repo.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setSelectedRepositoryId(repo.id)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: selected ? colors.accent : colors.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: selected ? '600' : '400',
                          color: selected ? colors.accent : colors.muted,
                        }}
                      >
                        {repo.name}
                      </Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            )}

            {recommendation && (
              <View
                style={{
                  borderWidth: 0.5,
                  borderColor: colors.border,
                  borderRadius: 10,
                  padding: 10,
                  gap: 4,
                }}
              >
                {recommendation.kind === 'recommended' ? (
                  <>
                    <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                      {uiText('Advisory routing recommendation')}: {recommendation.modelLabel}
                    </Text>
                    <Text style={[styles.text, { fontSize: 13 }]}>{recommendation.detail}</Text>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {recommendation.advisoryNote}
                    </Text>
                  </>
                ) : recommendation.kind === 'none' ? (
                  <>
                    <Text style={[styles.text, { fontSize: 13 }]}>{recommendation.detail}</Text>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {recommendation.advisoryNote}
                    </Text>
                  </>
                ) : (
                  <Text style={[styles.muted, { fontSize: 12 }]}>{recommendation.detail}</Text>
                )}
              </View>
            )}

            {error ? (
              <Text style={{ color: colors.error, fontSize: 13 }}>{error}</Text>
            ) : rows.length === 0 && !busy ? (
              <Text style={styles.muted}>{uiText('No runs yet.')}</Text>
            ) : (
              rows.map((row) => {
                const tokensText =
                  evidenceSupported && row.tokenRuns === 0
                    ? '—'
                    : `${Math.round(row.avgTokens ?? 0).toLocaleString()} ${uiText('Tokens')}`
                const cost = formatScorecardCost(row, evidenceSupported, uiText)
                const costText = [cost.primary, cost.secondary].filter(Boolean).join(' · ')
                const verification = formatScorecardVerification(row, uiText)
                return (
                  <View
                    key={`${row.provider}:${row.model}:${row.mixedModels ? 'mixed' : 'single'}`}
                    style={{
                      borderTopWidth: 0.5,
                      borderColor: colors.border,
                      paddingTop: 8,
                      gap: 3,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.text, { fontWeight: '600', flexShrink: 1 }]}>
                        {row.provider} / {row.model}
                      </Text>
                      {evidenceSupported && row.routing?.status === 'recommended' && (
                        <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
                          {uiText('Recommended')}
                        </Text>
                      )}
                      {evidenceSupported && row.mixedModels && (
                        <Text style={[styles.muted, { fontSize: 12 }]}>{uiText('Mixed')}</Text>
                      )}
                    </View>
                    {evidenceSupported && (
                      <Text style={[styles.text, { fontSize: 12 }]}>
                        {`${uiText('Verified')}: ${[verification.primary, verification.secondary].filter(Boolean).join(' · ')}`}
                      </Text>
                    )}
                    <Text style={styles.muted}>
                      {`${row.runs} ${uiText('Runs')} · ${tokensText} · ${costText}`}
                    </Text>
                  </View>
                )
              })
            )}
          </View>
        )}
      </ScrollView>
    </View>
  )
}
