import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../../ui/layout/scroll'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
export function PullTabs({
  value,
  items,
  onChange,
}: {
  value: string
  items: Array<{ id: string; name: string }>
  onChange: (id: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, highContrast } = useTheme()

  return (
    <ScrollView
      horizontal
      persistentScrollbar={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 0 }}
    >
      <View
        accessibilityRole="tablist"
        accessibilityLabel={uiText('Pull request tabs')}
        style={{
          flexDirection: 'row',
          padding: 3,
          borderRadius: 999,
          borderWidth: highContrast ? 1 : 0,
          borderColor: colors.border,
          backgroundColor: colors.surface,
        }}
      >
        {items.map((item) => (
          <Pressable
            key={item.id}
            testID={`PR ${item.id}`}
            accessibilityRole="tab"
            accessibilityLabel={item.name}
            accessibilityState={{ selected: item.id === value }}
            onPress={() => onChange(item.id)}
            style={({ pressed }) => ({
              paddingHorizontal: 14,
              minHeight: 44,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 999,
              borderWidth: item.id === value && highContrast ? 1 : 0,
              borderColor: colors.text,
              backgroundColor: pressed
                ? colors.elevated
                : item.id === value
                  ? colors.selection
                  : 'transparent',
            })}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: '600',
                color: item.id === value ? colors.text : colors.muted,
              }}
            >
              {item.name}
            </Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  )
}
