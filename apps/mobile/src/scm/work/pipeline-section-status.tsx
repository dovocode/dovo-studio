import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function PipelineSectionStatus({
  label,
  state,
  connected,
}: {
  label: string
  state: {
    ready: boolean
    error: string
    busy: boolean
    detail?: { stale?: boolean }
    refresh: () => void
  }
  connected: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  if (state.ready && !state.error && !state.detail?.stale) return null
  const hairline = highContrast ? 1 : 0.5
  const refreshLabel = uiText('Refresh {value0}', { value0: label.toLowerCase() })
  const refreshDisabled = !connected || state.busy
  return (
    <View
      accessibilityLabel={uiText('{value0} loading status', { value0: label })}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 12,
        borderWidth: hairline,
        borderColor: state.error ? colors.error : colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <Text
        accessibilityRole={state.error ? 'alert' : undefined}
        style={[
          state.error ? styles.error : styles.muted,
          { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 17 },
        ]}
      >
        {state.error
          ? `${label}: ${state.error}`
          : state.ready
            ? uiText('{value0}: showing cached data.', { value0: label })
            : connected
              ? uiText('Loading {value0}…', { value0: label.toLowerCase() })
              : uiText('{value0}: connect to load this section.', { value0: label })}
      </Text>
      {(!state.busy || state.ready) && (
        <Pressable
          testID={refreshLabel}
          accessibilityRole="button"
          accessibilityLabel={refreshLabel}
          accessibilityState={{ disabled: refreshDisabled }}
          disabled={refreshDisabled}
          hitSlop={6}
          onPress={() => {
            if (!refreshDisabled) state.refresh()
          }}
          style={({ pressed }) => ({
            paddingHorizontal: 11,
            paddingVertical: 6,
            minHeight: 32,
            borderRadius: 999,
            borderWidth: hairline,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.selection : colors.elevated,
            justifyContent: 'center',
            alignItems: 'center',
            flexShrink: 0,
            opacity: refreshDisabled ? 0.4 : pressed ? 0.8 : 1,
          })}
        >
          <Text style={{ fontSize: 12.5, lineHeight: 16, fontWeight: '600', color: colors.accent }}>
            {refreshLabel}
          </Text>
        </Pressable>
      )}
    </View>
  )
}
