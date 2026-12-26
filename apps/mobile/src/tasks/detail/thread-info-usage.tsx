import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { View } from 'react-native'
import {
  contextMeter,
  formatQuotaReset,
  threadPlanLimits,
  type PlanLimit,
  type Task,
} from '@dovo/protocol'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function ThreadInfoUsage({
  task,
  planLimits,
  detailed = true,
}: {
  task: Task
  /** Older computers do not report plan limits. */
  planLimits?: readonly PlanLimit[]
  detailed?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const meter = contextMeter(task)
  const usage = task.contextUsage
  const limits = threadPlanLimits(task, planLimits ?? [])
  const limitColor = { ok: colors.text, warn: colors.warning, low: colors.error }
  if (!meter && !detailed && !limits.length) return null
  return (
    <View accessibilityLabel={uiText('Context usage')} style={{ gap: 5 }}>
      {limits.map((limit) => (
        <View
          key={limit.key}
          accessible
          accessibilityHint={formatQuotaReset(limit.resetsAt)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <Text style={styles.muted}>{uiText(limit.window)}</Text>
          <Text
            style={{
              color: limitColor[limit.level],
              fontSize: 13,
              fontWeight: '500',
              fontVariant: ['tabular-nums'],
            }}
          >
            {uiText('{value0}% left', { value0: limit.left })}
          </Text>
        </View>
      ))}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <Text style={styles.muted}>
          <InterfaceText>{'Context'}</InterfaceText>
        </Text>
        <Text
          style={{
            color: colors.text,
            fontSize: 13,
            fontWeight: '500',
            fontVariant: ['tabular-nums'],
          }}
        >
          {meter
            ? `${meter.short}${meter.percent !== undefined ? uiText(' used') : uiText(' tokens')}`
            : uiText('Not reported')}
        </Text>
      </View>
      {meter?.percent !== undefined && (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={meter.label}
          accessibilityValue={{ min: 0, max: 100, now: meter.percent }}
          style={{ height: 3, backgroundColor: colors.border, borderRadius: 2, overflow: 'hidden' }}
        >
          <View
            style={{
              height: 3,
              width: `${meter.percent}%`,
              backgroundColor:
                meter.level === 'full'
                  ? colors.error
                  : meter.level === 'warn'
                    ? colors.warning
                    : colors.accent,
            }}
          />
        </View>
      )}
      {detailed && (
        <Text style={styles.muted}>
          {usage?.used !== undefined
            ? uiText('{value0}{value1} tokens in this session{value2}', {
                value0: usage.used.toLocaleString(),
                value1: usage.limit ? ` of ${usage.limit.toLocaleString()}` : '',
                value2: usage.limit ? '.' : ' · Window size not reported.',
              })
            : uiText('Available after the provider reports context usage.')}
        </Text>
      )}
    </View>
  )
}
