import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { permissionPolicyLabel, type Agent } from '@dovo/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Text } from '../../ui/content/text'
import Animated, { Easing, FadeIn, Keyframe, ReduceMotion } from 'react-native-reanimated'
import { accessPermissionIcon } from '../../agents/access-mode-list'
import { HarnessIcon } from '../../agents/harness-icon'
import { Icon } from '../../ui/controls/icon'
import { Surface } from '../../ui/layout/surface'
import { useTheme } from '../../ui/theme'

/** Room the model line takes under the one-line message field. */
export const COMPOSER_AGENT_LINE = 34

/** What the next message runs with. */
export type ComposerAgentSummary = {
  agent?: Agent
  automatic?: 'auto' | 'smart'
  model: string
  reasoning: string
  ultra: boolean
  fast: boolean
}

const FOCUS_HANDOFF_MS = 60

/** Stays active for a moment, so keyboard focus can move from the field to the buttons below it. */
export function useComposerActive(engaged: boolean) {
  const [active, setActive] = useState(engaged)
  useEffect(() => {
    if (engaged) {
      setActive(true)
      return
    }
    const timer = setTimeout(() => setActive(false), FOCUS_HANDOFF_MS)
    return () => clearTimeout(timer)
  }, [engaged])
  return engaged || active
}

const glide = Easing.bezier(0.22, 1, 0.36, 1)
const inLine = { translateX: 42, translateY: -34, scale: 0.86 }
const atRest = { translateX: 0, translateY: 0, scale: 1 }
const at = ({ translateX, translateY, scale }: typeof atRest) => ({
  transform: [{ translateX }, { translateY }, { scale }],
})

/** The line and the model button travel the same path, so one appears to become the other. */
function useMorph() {
  const { reduceMotion } = useTheme()
  const motion = reduceMotion ? ReduceMotion.Always : ReduceMotion.System
  return {
    // Liquid glass does not draw inside a view that starts transparent, so only its text fades in.
    leaveLine: (fromLine: boolean) =>
      new Keyframe({
        0: at(fromLine ? inLine : { ...inLine, translateX: 0 }),
        100: { ...at(atRest), easing: glide },
      })
        .duration(280)
        .reduceMotion(motion),
    joinLine: (fromLine: boolean) =>
      new Keyframe({
        0: at(atRest),
        100: {
          ...at(fromLine ? inLine : { ...inLine, translateX: 0 }),
          easing: glide,
        },
      })
        .duration(200)
        .reduceMotion(motion),
    showText: FadeIn.duration(180).delay(40).reduceMotion(motion),
    showLine: FadeIn.duration(160).delay(120).reduceMotion(motion),
    dropLine: new Keyframe({
      0: { opacity: 1, ...at(atRest) },
      100: {
        opacity: 0,
        ...at({ translateX: -inLine.translateX, translateY: -inLine.translateY, scale: 1.16 }),
        easing: glide,
      },
    })
      .duration(180)
      .reduceMotion(motion),
  }
}

function SummaryText({
  summary,
  small = false,
}: {
  summary: ComposerAgentSummary
  small?: boolean
}) {
  const { colors } = useTheme()
  const iconSize = small ? 11 : 14
  return (
    <>
      {summary.automatic ? (
        <Icon
          name={summary.automatic === 'auto' ? 'tune' : 'maestro'}
          size={iconSize}
          color={colors.muted}
        />
      ) : (
        <>
          {summary.agent && (
            <HarnessIcon
              provider={summary.agent.provider}
              harness={summary.agent}
              size={iconSize}
            />
          )}
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              fontSize: small ? 11 : 12.5,
              fontWeight: '500',
              color: small ? colors.muted : colors.text,
            }}
          >
            {summary.model}
          </Text>
        </>
      )}
      {summary.fast && <Icon name="fast" size={small ? 10 : 12} color={colors.muted} filled />}
      {!summary.automatic && summary.ultra && (
        <Icon name="ultra" size={small ? 10 : 12} color={colors.muted} />
      )}
      <Text
        numberOfLines={1}
        style={{ flexShrink: 0, fontSize: small ? 11 : 11.5, color: colors.muted }}
      >
        {summary.reasoning}
      </Text>
    </>
  )
}

function useSummaryValue(summary: ComposerAgentSummary) {
  const kind = summary.automatic ? 'difficulty' : 'reasoning'
  return `${summary.model}, ${summary.reasoning} ${kind}${summary.fast ? ', Fast mode' : ''}`
}

/** The model and reasoning inside a composer that is not in use. */
export function ComposerAgentLine({
  summary,
  disabled,
  onPress,
}: {
  summary: ComposerAgentSummary
  disabled: boolean
  onPress: () => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const fullAccess = summary.agent?.permission === 'full-access'
  const { showLine, dropLine } = useMorph()
  const value = useSummaryValue(summary)
  return (
    <Animated.View
      testID="Composer model line"
      entering={showLine}
      exiting={dropLine}
      style={{ flexShrink: 1, minWidth: 0 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Agent & model')}
        accessibilityValue={{
          text: fullAccess ? [value, uiText('Full access')].join(', ') : value,
        }}
        accessibilityState={{ disabled }}
        disabled={disabled}
        accessibilityHint={uiText('Shows the model and access buttons')}
        onPress={onPress}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          minWidth: 44,
          minHeight: 44,
        }}
      >
        <SummaryText summary={summary} small />
        {fullAccess && (
          <Icon name={accessPermissionIcon('full-access')} color={colors.warning} size={12} />
        )}
      </Pressable>
    </Animated.View>
  )
}

function TrayButton({
  label,
  value,
  disabled,
  onPress,
  onFocusChange,
  fromLine = false,
  children,
}: {
  label: string
  value: string
  disabled: boolean
  onPress: () => void
  onFocusChange: (focused: boolean) => void
  /** The model button starts where the model line was, and gives way when space is short. */
  fromLine?: boolean
  children: ReactNode
}) {
  const { leaveLine, joinLine, showText } = useMorph()
  return (
    <Animated.View
      entering={leaveLine(fromLine)}
      exiting={joinLine(fromLine)}
      style={{ flexShrink: fromLine ? 1 : 0, minWidth: 0 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityValue={{ text: value }}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPressIn={() => onFocusChange(true)}
        onPressOut={() => onFocusChange(false)}
        onFocus={() => onFocusChange(true)}
        onBlur={() => onFocusChange(false)}
        onPress={onPress}
        style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}
      >
        <Surface glass interactive={!disabled} borderRadius={999}>
          <Animated.View
            entering={showText}
            style={{
              minWidth: 44,
              minHeight: 34,
              opacity: disabled ? 0.5 : 1,
              paddingHorizontal: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
            }}
          >
            {children}
          </Animated.View>
        </Surface>
      </Pressable>
    </Animated.View>
  )
}

/** The model and access buttons under a composer that is in use. */
export function ComposerAgentTray({
  summary,
  nextTurn,
  modelDisabled,
  onOpenModel,
  accessAgent,
  accessDisabled,
  onOpenAccess,
  onFocusChange,
}: {
  summary: ComposerAgentSummary
  /** The choice applies to the next message, not to the running one. */
  nextTurn: boolean
  modelDisabled: boolean
  onOpenModel: () => void
  /** Set when access can be changed from the composer. */
  accessAgent?: Agent
  accessDisabled: boolean
  onOpenAccess: () => void
  onFocusChange: (focused: boolean) => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const value = useSummaryValue(summary)
  useEffect(() => () => onFocusChange(false), [onFocusChange])
  const access = accessAgent && uiText(permissionPolicyLabel(accessAgent))
  const accessColor = accessAgent?.permission === 'full-access' ? colors.warning : colors.muted
  return (
    <View
      pointerEvents="box-none"
      testID="Composer AI tray"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        minHeight: 40,
        paddingHorizontal: 2,
        paddingTop: 4,
      }}
    >
      <TrayButton
        fromLine
        label={uiText('Agent & model')}
        value={`${nextTurn ? 'Next turn: ' : ''}${value}`}
        disabled={modelDisabled}
        onPress={onOpenModel}
        onFocusChange={onFocusChange}
      >
        <SummaryText summary={summary} />
        <Icon name="down" size={10} color={colors.muted} />
      </TrayButton>
      {accessAgent && access && (
        <TrayButton
          label={uiText('Configure thread permissions')}
          value={access}
          disabled={accessDisabled}
          onPress={onOpenAccess}
          onFocusChange={onFocusChange}
        >
          <Icon name={accessPermissionIcon(accessAgent.permission)} size={13} color={accessColor} />
          <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: accessColor }}>
            {access}
          </Text>
        </TrayButton>
      )}
    </View>
  )
}
