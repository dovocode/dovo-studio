import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { MissionProgram } from '@dovo/protocol'
import { View } from 'react-native'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import { summarizeMissionProgramState } from './mission-program-summary'

export { summarizeMissionProgramState, type MissionProgramSummary } from './mission-program-summary'

export function MobileMissionProgramCard({
  supported,
  program,
  busy = false,
  onTogglePause,
}: {
  supported: boolean
  program: MissionProgram | null
  busy?: boolean
  onTogglePause: (programId: string, nextPaused: boolean) => void | Promise<void>
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()

  if (!supported) {
    return (
      <View style={[styles.card, { gap: 6 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Mission programs')}</Text>
        <Text style={styles.muted}>
          {uiText(
            'Update this computer runtime to inspect Mission charters and panic pause controls.',
          )}
        </Text>
      </View>
    )
  }

  if (!program) {
    return (
      <View style={[styles.card, { gap: 6 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Mission programs')}</Text>
        <Text style={styles.muted}>
          {uiText('No active Mission programs configured on this computer.')}
        </Text>
      </View>
    )
  }

  const summary = summarizeMissionProgramState(program)

  return (
    <View style={[styles.card, { gap: 10 }]}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.text, { fontWeight: '600' }]}>{program.charter.name}</Text>
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {uiText('KPIs {value0}/{value1} · Spend {value2}% · Retries {value3}%', {
              value0: String(summary.kpisOnTarget),
              value1: String(summary.totalKpis),
              value2: String(summary.spendPct),
              value3: String(summary.retryPct),
            })}
          </Text>
        </View>
        <Text
          style={{
            fontSize: 12,
            fontWeight: '600',
            color: summary.isPaused ? colors.error : colors.success,
          }}
        >
          {summary.isPaused ? uiText('Paused') : uiText('Active')}
        </Text>
      </View>

      {program.kpis.slice(0, 4).map((kpi) => (
        <View
          key={kpi.id}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTopWidth: 1,
            borderColor: colors.border,
            paddingTop: 6,
          }}
        >
          <Text style={[styles.text, { fontSize: 13 }]}>{kpi.label}</Text>
          <Text style={[styles.muted, { fontSize: 13 }]}>
            {`${kpi.currentValue}${kpi.unit} / ${kpi.targetValue}${kpi.unit}`}
          </Text>
        </View>
      ))}

      {program.charter.humanGates.length > 0 && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('Human gates: {value0}', {
            value0: program.charter.humanGates.join(', '),
          })}
        </Text>
      )}

      <Action
        destructive={!summary.isPaused}
        secondary={summary.isPaused}
        disabled={busy}
        label={summary.isPaused ? uiText('Resume mission program') : uiText('Panic pause mission')}
        onPress={() => void onTogglePause(program.id, !summary.isPaused)}
      />
    </View>
  )
}
