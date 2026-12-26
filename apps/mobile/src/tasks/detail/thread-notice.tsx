import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { Text } from '../../ui/content/text'
import { Icon, type IconName } from '../../ui/controls/icon'
import { useTheme } from '../../ui/theme'

export type ThreadNoticeAction = { label: string; onPress: () => void; disabled?: boolean }

/** One calm row for thread state: an icon, what happened, and the quiet action that follows. */
export function ThreadNotice({
  icon,
  tone = 'neutral',
  message,
  messageLines,
  messageAction,
  actions = [],
  error,
}: {
  icon: IconName
  tone?: 'neutral' | 'warning'
  message: string
  messageLines?: number
  /** Opens what the message names, such as a parent thread. */
  messageAction?: ThreadNoticeAction
  actions?: readonly ThreadNoticeAction[]
  error?: string
}) {
  const { colors, styles, highContrast } = useTheme()
  const ink = tone === 'warning' ? colors.warning : colors.muted
  const body = (
    <>
      <Icon name={icon} size={16} color={ink} />
      <Text
        numberOfLines={messageLines}
        style={{ flex: 1, minWidth: 0, color: colors.text, fontSize: 13, lineHeight: 18 }}
      >
        {message}
      </Text>
    </>
  )
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        marginHorizontal: 16,
        marginVertical: 4,
        borderRadius: designTokens.radius.card,
        borderWidth: highContrast ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
        {messageAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={messageAction.label}
            accessibilityState={{ disabled: !!messageAction.disabled }}
            disabled={messageAction.disabled}
            onPress={messageAction.onPress}
            style={({ pressed }) => ({
              ...bodyLayout,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            {body}
          </Pressable>
        ) : (
          <View style={bodyLayout}>{body}</View>
        )}
        {actions.map((action) => (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            accessibilityState={{ disabled: !!action.disabled }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              minWidth: designTokens.touchTarget,
              marginLeft: 'auto',
              paddingHorizontal: 12,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: designTokens.radius.card,
              opacity: action.disabled ? 0.4 : 1,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Text style={{ color: colors.accent, fontSize: 13, lineHeight: 18, fontWeight: '600' }}>
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {!!error && (
        <Text
          accessibilityRole="alert"
          style={[styles.error, { paddingHorizontal: 12, paddingBottom: 10 }]}
        >
          {error}
        </Text>
      )}
    </View>
  )
}

const bodyLayout = {
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: 160,
  minHeight: designTokens.touchTarget,
  flexDirection: 'row',
  alignItems: 'center',
  gap: 10,
  paddingLeft: 12,
  paddingRight: 8,
  paddingVertical: 10,
} as const
