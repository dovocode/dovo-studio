import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { searchThreadMessages, type ThreadSearchHit } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SearchField } from '../../../ui/controls/field'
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
          <Text style={[styles.muted, { fontSize: 12 }]}>
            {hits.length > 0 ? `${safeIndex + 1}/${hits.length}` : '0/0'}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Previous')}
          disabled={!hits.length}
          onPress={() => step(-1)}
          style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={styles.text}>{'↑'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Next')}
          disabled={!hits.length}
          onPress={() => step(1)}
          style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={styles.text}>{'↓'}</Text>
        </Pressable>
        {onClose && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Close')}
            onPress={onClose}
            style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={styles.muted}>{'×'}</Text>
          </Pressable>
        )}
      </View>
      {current && (
        <Pressable onPress={() => onSelectMessage?.(current)}>
          <Text numberOfLines={2} style={[styles.muted, { fontSize: 12 }]}>
            {current.snippet}
          </Text>
        </Pressable>
      )}
    </View>
  )
}
