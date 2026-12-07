import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'

const scorecardResponseSchema = mutableStruct({
  scorecard: mutableArray(
    mutableStruct({
      provider: Schema.String,
      model: Schema.String,
      runs: Schema.Number,
      totalCostUsd: Schema.Number,
      avgTokens: Schema.optional(Schema.Number),
    }),
  ),
})

type ScorecardRow = Schema.Schema.Type<typeof scorecardResponseSchema>['scorecard'][number]

export default function FrontierLabsScreen() {
  const uiText = useInterfaceText()
  const { connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rows, setRows] = useState<ScorecardRow[]>([])

  const loadScorecard = useCallback(async () => {
    if (!connected) return
    setBusy(true)
    setError('')
    try {
      const result = await call(
        '/api/analytics/model-scorecard',
        undefined,
        scorecardResponseSchema,
        'GET',
      )
      setRows(result.scorecard)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [call, connected])

  useEffect(() => {
    void loadScorecard()
  }, [loadScorecard])

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={[styles.title, { fontSize: 20 }]}>{uiText('Frontier Labs')}</Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()}>
          <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
            {uiText('Done')}
          </Text>
        </Pressable>
      </View>

      {!connected ? (
        <View style={[styles.card, { gap: 8 }]}>
          <Text style={styles.muted}>
            {uiText('Connect a computer to see recorded usage and account limits.')}
          </Text>
        </View>
      ) : (
        <View style={[styles.card, { gap: 10 }]}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Model')}</Text>
            <Action
              label={busy ? uiText('Loading…') : uiText('Refresh')}
              secondary
              disabled={busy}
              onPress={() => void loadScorecard()}
            />
          </View>
          {error ? (
            <Text style={{ color: colors.error, fontSize: 13 }}>{error}</Text>
          ) : rows.length === 0 && !busy ? (
            <Text style={styles.muted}>{uiText('No runs yet.')}</Text>
          ) : (
            rows.map((row) => (
              <View
                key={`${row.provider}:${row.model}`}
                style={{
                  borderTopWidth: 0.5,
                  borderColor: colors.border,
                  paddingTop: 8,
                  gap: 2,
                }}
              >
                <Text style={[styles.text, { fontWeight: '600' }]}>
                  {row.provider} / {row.model}
                </Text>
                <Text style={styles.muted}>
                  {`${row.runs} · ${Math.round(row.avgTokens ?? 0).toLocaleString()} ${uiText('Tokens')} · $${row.totalCostUsd.toFixed(2)}`}
                </Text>
              </View>
            ))
          )}
        </View>
      )}
    </ScrollView>
  )
}
