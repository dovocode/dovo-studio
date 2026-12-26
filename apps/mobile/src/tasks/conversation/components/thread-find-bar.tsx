import { designTokens } from '@dovo/design'
import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { searchThreadMessages, type ThreadSearchHit } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SearchField } from '../../../ui/controls/field'
import { Icon, type IconName } from '../../../ui/controls/icon'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'

/** Mobile Find-in-Thread bar powered by shared `searchThreadMessages` (#84). */
export function ThreadFindBar({
  messages,
  onSelectMessage,
  onClose,
}: {
  messages: ReadonlyArray<{ id: string; role: string; text?: string }>
  onSelectMessage?: (hit: ThreadSearchHit) => void
  onClose?: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const hits = useMemo(() => searchThreadMessages(messages, query), [messages, query])
  const safeIndex = hits.length ? Math.min(index, hits.length - 1) : 0
  const current = hits[safeIndex]

  const step = (delta: -1 | 1) => {
    if (!hits.length) return
    const next = (safeIndex + delta + hits.length) % hits.length
    setIndex(next)
    const hit = hits[next]
    if (hit) onSelectMessage?.(hit)
  }

  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingVertical: 8,
        gap: 6,
        borderBottomWidth: 0.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <SearchField
            label={uiText('Search')}
            value={query}
            placeholder={uiText('Search')}
            autoFocus
            onChangeText={(value) => {
              setQuery(value)
              setIndex(0)
              const nextHits = searchThreadMessages(messages, value)
              if (nextHits[0]) onSelectMessage?.(nextHits[0])
            }}
          />
        </View>
        {query.trim().length > 0 && (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.muted, { fontSize: 12, fontVariant: ['tabular-nums'] }]}
          >
            {hits.length > 0 ? `${safeIndex + 1}/${hits.length}` : '0/0'}
          </Text>
        )}
        <View style={{ flexDirection: 'row' }}>
          <FindButton
            label={uiText('Previous')}
            icon="moveUp"
            disabled={!hits.length}
            onPress={() => step(-1)}
          />
          <FindButton
            label={uiText('Next')}
            icon="moveDown"
            disabled={!hits.length}
            onPress={() => step(1)}
          />
          {onClose && <FindButton label={uiText('Close')} icon="close" onPress={onClose} />}
        </View>
      </View>
      {current && (
        <Pressable
          accessibilityRole="button"
          onPress={() => onSelectMessage?.(current)}
          style={({ pressed }) => ({
            minHeight: designTokens.touchTarget,
            justifyContent: 'center',
            borderRadius: 8,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <Text numberOfLines={2} style={[styles.muted, { fontSize: 12 }]}>
            {current.snippet}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

/** React Native buttons keep the search field focused. The SwiftUI `IconButton` can blur it. */
function FindButton({
  label,
  icon,
  disabled = false,
  onPress,
}: {
  label: string
  icon: IconName
  disabled?: boolean
  onPress: () => void
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: designTokens.touchTarget,
        height: designTokens.touchTarget,
        borderRadius: designTokens.touchTarget / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.selection : 'transparent',
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon name={icon} size={18} color={colors.text} />
    </Pressable>
  )
}
