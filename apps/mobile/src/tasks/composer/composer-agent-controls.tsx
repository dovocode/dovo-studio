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

/** Room the model line takes under the one-line message field, when it has something to say. */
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
/** With no line to become, the buttons slide out from under the composer. */
const underComposer = { translateX: 0, translateY: -12, scale: 0.94 }
const atRest = { translateX: 0, translateY: 0, scale: 1 }
const at = ({ translateX, translateY, scale }: typeof atRest) => ({
  transform: [{ translateX }, { translateY }, { scale }],
})

const morphOrigins = {
  line: inLine,
  besideLine: { ...inLine, translateX: 0 },
  composer: underComposer,
}
type MorphOrigin = keyof typeof morphOrigins

/** The line and the model button travel the same path, so one appears to become the other. */
function useMorph() {
  const { reduceMotion } = useTheme()
  const motion = reduceMotion ? ReduceMotion.Always : ReduceMotion.System
  return {
    // Liquid glass does not draw inside a view that starts transparent, so only its text fades in.
    leaveLine: (from: MorphOrigin) =>
      new Keyframe({
        0: at(morphOrigins[from]),
        100: { ...at(atRest), easing: glide },
      })
        .duration(280)
        .reduceMotion(motion),
    joinLine: (to: MorphOrigin) =>
      new Keyframe({
        0: { opacity: 1, ...at(atRest) },
        100: {
          opacity: to === 'composer' ? 0 : 1,
          ...at(morphOrigins[to]),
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
              fontSize: small ? 12 : 13,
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
      <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: 12, color: colors.muted }}>
        {summary.reasoning}
      </Text>
    </>
  )
}

function useSummaryValue(summary: ComposerAgentSummary) {
  const kind = summary.automatic ? 'difficulty' : 'reasoning'
  return `${summary.model}, ${summary.reasoning} ${kind}${summary.fast ? ', Fast mode' : ''}`
}

/** Inside a resting composer, one line names what the next message runs with: the model of a
 * new thread and its access, a next-turn model, or an access problem. */
export function ComposerAgentLine({
  summary,
  nextTurn,
  accessAgent,
  issue,
  disabled,
  onPress,
}: {
  summary: ComposerAgentSummary
  /** The model differs from the thread and applies to the next message. */
  nextTurn: boolean
  /** Set before the first message, when the line also names the access mode. */
  accessAgent?: Agent
  /** Why the current access settings cannot run. */
  issue?: string
  disabled: boolean
  onPress: () => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const fullAccess = summary.agent?.permission === 'full-access'
  const access = accessAgent && uiText(permissionPolicyLabel(accessAgent))
  const accessColor = fullAccess ? colors.warning : colors.muted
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
          text: [
            nextTurn && uiText('Next'),
            value,
            access ?? (fullAccess && uiText('Full access')),
            issue,
          ]
            .filter(Boolean)
            .join(', '),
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
        {nextTurn && (
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
            {uiText('Next')}
          </Text>
        )}
        <SummaryText summary={summary} small />
        {accessAgent && access && !issue ? (
          <>
            <Icon
              name={accessPermissionIcon(accessAgent.permission)}
              color={accessColor}
              size={11}
            />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: accessColor }}>
              {access}
            </Text>
          </>
        ) : (
          (fullAccess || issue) && (
            <Icon
              name={issue ? 'error' : accessPermissionIcon('full-access')}
              color={colors.warning}
              size={12}
            />
          )
        )}
      </Pressable>
    </Animated.View>
  )
}

function TrayButton({
  label,
  value,
  hint,
  role = 'button',
  checked,
  active = false,
  disabled,
  onPress,
  onFocusChange,
  origin,
  shrink = false,
  children,
}: {
  label: string
  value: string
  hint?: string
  role?: 'button' | 'switch'
  checked?: boolean
  active?: boolean
  disabled: boolean
  onPress: () => void
  onFocusChange: (focused: boolean) => void
  origin: MorphOrigin
  /** Gives way when space is short. */
  shrink?: boolean
  children: ReactNode
}) {
  const { colors } = useTheme()
  const { leaveLine, joinLine, showText } = useMorph()
  return (
    <Animated.View
      entering={leaveLine(origin)}
      exiting={joinLine(origin)}
      style={{ flexShrink: shrink ? 1 : 0, minWidth: 0 }}
    >
      <Pressable
        accessibilityRole={role}
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityValue={{ text: value }}
        accessibilityState={{
          disabled,
          ...(role === 'switch' ? { checked } : {}),
        }}
        disabled={disabled}
        onPressIn={() => onFocusChange(true)}
        onPressOut={() => onFocusChange(false)}
        onFocus={() => onFocusChange(true)}
        onBlur={() => onFocusChange(false)}
        onPress={onPress}
        style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}
      >
        <Surface
          glass
          interactive={!disabled}
          borderRadius={999}
          style={
            active ? { backgroundColor: colors.selection, borderColor: colors.accent } : undefined
          }
        >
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

export type ComposerDirectorControl = {
  enabled: boolean
  setupAdded: boolean
  disabled: boolean
  onToggle: () => void
  onOpenSetup: () => void
}

/** The model, access, and new-thread Director buttons under an engaged composer. */
export function ComposerAgentTray({
  summary,
  nextTurn,
  replacesLine,
  modelDisabled,
  onOpenModel,
  accessAgent,
  accessDisabled,
  onOpenAccess,
  director,
  onFocusChange,
}: {
  summary: ComposerAgentSummary
  /** The choice applies to the next message, not to the running one. */
  nextTurn: boolean
  /** The resting composer shows the model line, so the buttons travel to and from it. */
  replacesLine: boolean
  modelDisabled: boolean
  onOpenModel: () => void
  /** Set when access can be changed from the composer. */
  accessAgent?: Agent
  accessDisabled: boolean
  onOpenAccess: () => void
  /** Set on new threads when this computer supports Director mode. */
  director?: ComposerDirectorControl
  onFocusChange: (focused: boolean) => void
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const value = useSummaryValue(summary)
  useEffect(() => () => onFocusChange(false), [onFocusChange])
  const access = accessAgent && uiText(permissionPolicyLabel(accessAgent))
  const accessColor = accessAgent?.permission === 'full-access' ? colors.warning : colors.muted
  const accessButton = accessAgent && access && (
    <TrayButton
      origin={replacesLine ? 'besideLine' : 'composer'}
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
  )
  return (
    <View
      pointerEvents="box-none"
      testID="Composer AI tray"
      style={{
        flexDirection: 'row',
        flexWrap: director ? 'wrap' : 'nowrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        columnGap: 8,
        rowGap: 0,
        paddingHorizontal: 2,
        paddingTop: 4,
        minHeight: 40,
      }}
    >
      <TrayButton
        origin={replacesLine ? 'line' : 'composer'}
        shrink
        label={uiText('Agent & model')}
        value={`${nextTurn ? 'Next turn: ' : ''}${value}`}
        disabled={modelDisabled}
        onPress={onOpenModel}
        onFocusChange={onFocusChange}
      >
        <SummaryText summary={summary} />
        <Icon name="down" size={10} color={colors.muted} />
      </TrayButton>
      {director ? (
        <View
          pointerEvents="box-none"
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            columnGap: 6,
            rowGap: 0,
            flexShrink: 1,
          }}
        >
          <TrayButton
            origin="composer"
            role="switch"
            checked={director.enabled}
            active={director.enabled}
            label={uiText('Director')}
            hint={
              director.enabled
                ? uiText('Director mode is on: this thread runs its crew and watches threads')
                : uiText('Start this thread as a Director that runs crew and watches threads')
            }
            value={director.enabled ? uiText('On') : uiText('Off')}
            disabled={director.disabled}
            onPress={director.onToggle}
            onFocusChange={onFocusChange}
          >
            <Icon name="agents" size={13} color={director.enabled ? colors.accent : colors.muted} />
            <Text
              numberOfLines={1}
              style={{
                fontSize: 12,
                fontWeight: director.enabled ? '600' : '500',
                color: director.enabled ? colors.accent : colors.muted,
              }}
            >
              {uiText('Director')}
            </Text>
          </TrayButton>
          {director.enabled && (
            <TrayButton
              origin="composer"
              label={director.setupAdded ? uiText('Setup added') : uiText('Setup')}
              hint={uiText('Director setup')}
              value={director.setupAdded ? uiText('Setup added') : uiText('Setup')}
              disabled={director.disabled}
              onPress={director.onOpenSetup}
              onFocusChange={onFocusChange}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  fontWeight: director.setupAdded ? '600' : '500',
                  color: director.setupAdded ? colors.accent : colors.muted,
                }}
              >
                {director.setupAdded ? uiText('Setup added') : uiText('Setup')}
              </Text>
            </TrayButton>
          )}
          {accessButton}
        </View>
      ) : (
        accessButton
      )}
    </View>
  )
}
