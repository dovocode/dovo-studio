import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useForegroundInterval, useScreenActive } from '../../../runtime/state/app-active'
import { usePowerConstrained } from '../../../runtime/state/power'
import { useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { preparationElapsed, preparationActivity, type TaskPreparation } from '@dovo/protocol'
import { Text } from '../../../ui/content/text'
import { Icon } from '../../../ui/controls/icon'
import { useTheme, type MobileTheme } from '../../../ui/theme'
import { Action } from '../../../ui/controls/action'

/** Step-by-step progress while the runtime selects projects/models and prepares the agent. */
export function PreparationProgress({
  preparation,
  onRetry,
  retrying = false,
  retryError = '',
}: {
  preparation: TaskPreparation
  /** Offered when setup failed; starts the run again from the failed step. */
  onRetry?: () => void
  retrying?: boolean
  retryError?: string
}) {
  const uiText = useInterfaceText()

  const theme = useTheme()
  const { colors } = theme
  const local = useMemo(() => preparationStyles(theme), [theme])
  const { failed } = preparation
  const activity = preparationActivity(preparation)
  const screenActive = useScreenActive()
  const powerConstrained = usePowerConstrained()
  const still = theme.reduceMotion || powerConstrained || failed || !screenActive
  const [now, setNow] = useState(() => Date.now())
  const startedAtMs = Date.parse(preparation.startedAt)
  const elapsedMs = Number.isFinite(startedAtMs) ? Math.max(0, now - startedAtMs) : 0
  const elapsedInterval = failed ? null : powerConstrained || elapsedMs >= 60_000 ? 15_000 : 1000
  useForegroundInterval(() => setNow(Date.now()), elapsedInterval)
  const active = preparation.steps.find(
    (step) => step.state === 'active' || step.state === 'failed',
  )
  const elapsed = failed ? '' : preparationElapsed(preparation.startedAt, now)
  return (
    <View
      // A failed card holds a Retry button, which a grouped parent would hide from screen readers.
      accessible={!failed}
      accessibilityRole={failed ? undefined : 'progressbar'}
      accessibilityLabel={`${failed ? uiText('Thread startup stopped') : uiText('Starting thread')}. ${active ? active.label : ''}`}
      accessibilityValue={
        failed ? undefined : { min: 0, max: 100, now: Math.round(preparation.progress * 100) }
      }
      style={local.card}
    >
      <View style={local.header}>
        <Text style={local.title}>
          {failed
            ? (activity?.stopped ?? uiText('Thread startup stopped'))
            : (activity?.title ?? uiText('Starting thread'))}
        </Text>
        {!!elapsed && <Text style={local.elapsed}>{elapsed}</Text>}
      </View>
      {!!activity && !failed && <Text style={local.description}>{activity.description}</Text>}
      {preparation.steps.map((step) => (
        <View key={step.id} style={local.step}>
          <View style={local.marker}>
            {step.state === 'done' ? (
              <Icon name="check" size={14} color={colors.success} />
            ) : step.state === 'failed' ? (
              <Icon name="close" size={14} color={colors.error} />
            ) : step.state === 'active' ? (
              still ? (
                <Icon name="changes" size={14} color={colors.accent} />
              ) : (
                <ActivityIndicator size="small" color={colors.accent} />
              )
            ) : (
              <View style={local.pending} />
            )}
          </View>
          <View style={local.stepText}>
            <Text
              style={[
                local.label,
                step.state === 'active' && local.activeLabel,
                step.state === 'failed' && local.failedLabel,
              ]}
            >
              {step.label}
            </Text>
            {!!step.detail && (
              <Text numberOfLines={1} style={local.detail}>
                {step.detail}
              </Text>
            )}
          </View>
        </View>
      ))}
      {failed && (
        <View style={local.failure}>
          {!!preparation.error && (
            <Text selectable accessibilityRole="alert" style={local.error}>
              {preparation.error}
            </Text>
          )}
          {onRetry && (
            <>
              <Action
                label={retrying ? uiText('Retrying…') : uiText('Retry')}
                disabled={retrying}
                onPress={onRetry}
              />
              <Text style={local.description}>
                {retryError && retryError !== preparation.error
                  ? retryError
                  : uiText('Your message stays queued until the run starts.')}
              </Text>
            </>
          )}
        </View>
      )}
    </View>
  )
}

function preparationStyles({ colors, highContrast, typography }: MobileTheme) {
  return StyleSheet.create({
    card: {
      marginHorizontal: 16,
      marginVertical: 8,
      padding: 16,
      gap: 12,
      borderRadius: designTokens.radius.card,
      borderWidth: highContrast ? 1 : 0,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    title: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600' },
    elapsed: { color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] },
    step: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    marker: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
    pending: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.muted,
      opacity: highContrast ? 1 : 0.5,
    },
    stepText: { flex: 1, minHeight: 20, justifyContent: 'center', gap: 2 },
    label: { color: colors.muted, fontSize: 14, lineHeight: 20 },
    activeLabel: { color: colors.text, fontWeight: '600' },
    failedLabel: { color: colors.error, fontWeight: '600' },
    description: { color: colors.muted, fontSize: 12, lineHeight: 16 },
    detail: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: typography?.monospaceFontFamily,
    },
    failure: { gap: 10 },
    error: { color: colors.error, fontSize: 13, lineHeight: 18 },
  })
}
