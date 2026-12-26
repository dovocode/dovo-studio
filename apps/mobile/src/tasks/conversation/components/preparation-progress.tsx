import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useForegroundInterval, useScreenActive } from '../../../runtime/state/app-active'
import { usePowerConstrained } from '../../../runtime/state/power'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Animated, Easing, Platform, StyleSheet, View } from 'react-native'
import { preparationElapsed, preparationActivity, type TaskPreparation } from '@dovo/protocol'
import { Text } from '../../../ui/content/text'
import { Icon } from '../../../ui/controls/icon'
import { useTheme, type MobileColors } from '../../../ui/theme'
import { Action } from '../../../ui/controls/action'

const monospace = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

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

  const { colors, reduceMotion: prefersReducedMotion } = useTheme()
  const local = useMemo(() => preparationStyles(colors), [colors])
  const { failed } = preparation
  const activity = preparationActivity(preparation)
  const activityId = activity?.id
  const screenActive = useScreenActive()
  const powerConstrained = usePowerConstrained()
  const reduceMotion = prefersReducedMotion || powerConstrained || failed || !screenActive
  const [now, setNow] = useState(() => Date.now())
  const [trackWidth, setTrackWidth] = useState(0)
  const progress = useRef(new Animated.Value(preparation.progress)).current
  const sweep = useRef(new Animated.Value(0)).current
  const pulse = useRef(new Animated.Value(0)).current
  const startedAtMs = Date.parse(preparation.startedAt)
  const elapsedMs = Number.isFinite(startedAtMs) ? Math.max(0, now - startedAtMs) : 0
  const elapsedInterval = failed ? null : powerConstrained || elapsedMs >= 60_000 ? 15_000 : 1000
  useForegroundInterval(() => setNow(Date.now()), elapsedInterval)
  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(preparation.progress)
      return
    }
    const animation = Animated.timing(progress, {
      toValue: preparation.progress,
      duration: 450,
      easing: Easing.out((value) => Easing.cubic(value)),
      useNativeDriver: true,
    })
    animation.start()
    return () => animation.stop()
  }, [preparation.progress, reduceMotion, progress])
  useEffect(() => {
    if (reduceMotion || !trackWidth) return
    const loop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: 1600,
        easing: Easing.inOut((value) => Easing.ease(value)),
        useNativeDriver: true,
      }),
    )
    sweep.setValue(0)
    loop.start()
    return () => loop.stop()
  }, [reduceMotion, trackWidth, sweep])
  useEffect(() => {
    pulse.setValue(0)
    if (reduceMotion || !activityId) return
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 3200,
        easing: (value) => Easing.linear(value),
        useNativeDriver: true,
      }),
    )
    loop.start()
    return () => loop.stop()
  }, [reduceMotion, activityId, pulse])
  const active = preparation.steps.find(
    (step) => step.state === 'active' || step.state === 'failed',
  )
  const activityIcon = activity
    ? ({
        scope: 'scope',
        tune: 'tune',
        maestro: 'maestro',
        worktree: 'changes',
        restore: 'restore',
        fetch: 'moveDown',
        pull: 'pulls',
        setup: 'terminal',
        models: 'filters',
        agent: 'agents',
        other: 'loader',
      } as const)
    : undefined
  const stepIndex = preparation.steps.findIndex((step) => step === active)
  const elapsed = failed ? '' : preparationElapsed(preparation.startedAt, now)
  return (
    <View
      accessible
      accessibilityRole={failed ? undefined : 'progressbar'}
      accessibilityLabel={`${failed ? uiText('Thread startup stopped') : uiText('Starting thread')}. ${active ? active.label : ''}`}
      accessibilityValue={
        failed ? undefined : { min: 0, max: 100, now: Math.round(preparation.progress * 100) }
      }
      style={[local.card, failed && local.failedCard]}
    >
      <View style={local.header}>
        <Icon name="changes" size={16} color={colors.muted} />
        <Text style={local.title}>
          {failed ? uiText('Thread startup stopped') : uiText('Starting thread')}
        </Text>
        {!!elapsed && <Text style={local.elapsed}>{elapsed}</Text>}
      </View>
      {activity && activityIcon && (
        <View style={local.activity}>
          <View
            style={local.activityIcon}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Animated.View
              style={[
                local.activityHalo,
                {
                  opacity: pulse.interpolate({
                    inputRange: [0, 0.5, 1],
                    outputRange: [0.04, 0.14, 0.04],
                  }),
                  transform: [
                    {
                      scale: pulse.interpolate({
                        inputRange: [0, 0.5, 1],
                        outputRange: [1, 1.22, 1],
                      }),
                    },
                  ],
                },
              ]}
            />
            {!failed && (
              <Animated.View
                style={[
                  local.activityOrbit,
                  {
                    transform: [
                      {
                        rotate: pulse.interpolate({
                          inputRange: [0, 1],
                          outputRange: ['0deg', '360deg'],
                        }),
                      },
                    ],
                  },
                ]}
              />
            )}
            <Icon name={activityIcon[activity.id]} size={22} color={colors.accent} />
          </View>
          <View style={local.stepText}>
            <Text style={local.activityStep}>
              <InterfaceText values={{ value0: stepIndex + 1, value1: preparation.steps.length }}>
                {'Step {value0} of {value1}'}
              </InterfaceText>
            </Text>
            <Text style={local.activityTitle}>{failed ? activity.stopped : activity.title}</Text>
            <Text style={local.activityDescription}>{activity.description}</Text>
          </View>
        </View>
      )}
      <View style={local.steps}>
        {preparation.steps.map((step) => (
          <View key={step.id} style={local.step}>
            <View style={local.marker}>
              {step.state === 'done' ? (
                <View style={local.done}>
                  <Icon name="check" size={11} color={colors.success} />
                </View>
              ) : step.state === 'failed' ? (
                <View style={local.failedMarker}>
                  <Icon name="close" size={11} color={colors.error} />
                </View>
              ) : step.state === 'active' ? (
                reduceMotion ? (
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
                  step.state === 'done' && local.doneLabel,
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
      </View>
      {failed && (
        <View style={local.failure}>
          {!!preparation.error && (
            <Text selectable style={local.error}>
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
              <Text style={local.hint}>
                {retryError && retryError !== preparation.error
                  ? retryError
                  : uiText('Your message stays queued until the run starts.')}
              </Text>
            </>
          )}
        </View>
      )}
      <View
        style={[local.track, failed && local.hidden]}
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      >
        {trackWidth > 0 ? (
          <Animated.View
            style={[
              local.fill,
              {
                width: trackWidth,
                transform: [
                  {
                    translateX: progress.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-trackWidth * 0.96, 0],
                      extrapolate: 'clamp',
                    }),
                  },
                ],
              },
            ]}
          />
        ) : (
          <View
            style={[
              local.fill,
              { width: `${Math.max(4, Math.min(100, Math.round(preparation.progress * 100)))}%` },
            ]}
          />
        )}
        {!reduceMotion && !!trackWidth && (
          <Animated.View
            style={[
              local.sweep,
              {
                width: trackWidth / 4,
                transform: [
                  {
                    translateX: sweep.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-trackWidth / 4, trackWidth],
                    }),
                  },
                ],
              },
            ]}
          />
        )}
      </View>
    </View>
  )
}

function preparationStyles(colors: MobileColors) {
  return StyleSheet.create({
    card: {
      marginHorizontal: 16,
      marginVertical: 8,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 12,
    },
    activity: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 4,
    },
    activityIcon: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.elevated,
    },
    activityHalo: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      borderRadius: 16,
      backgroundColor: colors.accent,
    },
    activityOrbit: {
      position: 'absolute',
      top: -4,
      bottom: -4,
      left: -4,
      right: -4,
      borderRadius: 28,
      borderWidth: 1,
      borderColor: colors.border,
      borderTopColor: colors.accent,
      borderBottomColor: colors.accent,
    },
    activityStep: {
      color: colors.muted,
      fontSize: 10,
      fontWeight: '500',
      letterSpacing: 0.8,
      textTransform: 'uppercase',
    },
    activityTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
    activityDescription: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    title: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '600' },
    elapsed: { color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] },
    steps: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
    step: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    marker: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
    done: {
      width: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${colors.success}26`,
    },
    pending: {
      width: 8,
      height: 8,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: colors.muted,
      opacity: 0.6,
    },
    stepText: { flex: 1, minHeight: 20, justifyContent: 'center', gap: 2 },
    label: { color: colors.muted, fontSize: 14, lineHeight: 20 },
    activeLabel: { color: colors.text, fontWeight: '600' },
    doneLabel: { color: colors.muted },
    detail: { color: colors.muted, fontSize: 12, fontFamily: monospace },
    track: { height: 3, backgroundColor: colors.elevated, overflow: 'hidden' },
    hidden: { display: 'none' },
    failedCard: { borderColor: `${colors.error}66` },
    failedMarker: {
      width: 18,
      height: 18,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: `${colors.error}26`,
    },
    failedLabel: { color: colors.error, fontWeight: '600' },
    failure: {
      gap: 8,
      paddingHorizontal: 12,
      paddingBottom: 12,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    error: { color: colors.error, fontSize: 12, lineHeight: 17 },
    hint: { color: colors.muted, fontSize: 12 },
    fill: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: colors.accent },
    sweep: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      backgroundColor: colors.accent,
      opacity: 0.45,
    },
  })
}
