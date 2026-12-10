import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { View } from 'react-native'
import { pipelineSignal, type ForgePipelineJob } from '@dovo/protocol'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'

export function PipelineStepProgress({ job }: { job: ForgePipelineJob }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const steps = job.steps
  if (!steps?.length)
    return (
      <Text style={styles.muted}>
        <InterfaceText>{'Steps not reported'}</InterfaceText>
      </Text>
    )
  const completed = steps.filter((step) => pipelineSignal(step.status).phase === 'finished').length
  return (
    <View
      accessibilityLabel={uiText('{value0} step progress', { value0: job.name })}
      style={{ gap: 5 }}
    >
      <Text style={[styles.muted, { fontSize: 11, lineHeight: 14, fontVariant: ['tabular-nums'] }]}>
        <InterfaceText values={{ value0: completed, value1: steps.length }}>
          {'{value0}/{value1} steps complete'}
        </InterfaceText>
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3 }}>
        {steps.map((step) => {
          const signal = pipelineSignal(step.status)
          const color = {
            success: colors.success,
            danger: colors.error,
            warning: colors.warning,
            info: colors.accent,
            neutral: colors.muted,
          }[signal.tone]
          return (
            <View
              key={step.id}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`${step.name}: ${signal.label}`}
              style={{
                height: 4,
                minWidth: 8,
                flexGrow: 1,
                borderRadius: 999,
                backgroundColor: color,
                opacity: signal.tone === 'neutral' ? 0.25 : 1,
              }}
            />
          )
        })}
      </View>
    </View>
  )
}
