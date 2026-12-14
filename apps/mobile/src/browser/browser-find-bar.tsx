import { TextInput, View } from 'react-native'
import { BrowserBarSurface } from './browser-bar-surface'
import { MAX_FIND_QUERY_LENGTH } from './browser-page-tools'
import { browserCopy } from './browser-copy'
import { IconButton } from '../ui/controls/icon-button'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'

export function BrowserFindBar({
  query,
  activeMatch,
  totalMatches,
  truncated,
  pending,
  error,
  onQueryChange,
  onNext,
  onPrevious,
  onClose,
}: {
  query: string
  activeMatch: number
  totalMatches: number
  truncated: boolean
  pending: boolean
  error?: string
  onQueryChange: (value: string) => void
  onNext: () => void
  onPrevious: () => void
  onClose: () => void
}) {
  const { colors, styles } = useTheme()
  const hasQuery = query.trim().length > 0
  const summary = hasQuery
    ? pending && totalMatches === 0
      ? browserCopy.searchingPage
      : browserCopy.findMatchSummary(activeMatch, totalMatches, truncated)
    : ''
  const stepDisabled = pending || totalMatches === 0

  return (
    <View
      accessibilityLabel={browserCopy.findInPage}
      style={{ paddingHorizontal: 10, paddingTop: 4, gap: 4 }}
    >
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <BrowserBarSurface
        testID="Browser find bar"
        style={{
          borderRadius: 999,
          paddingLeft: 14,
          paddingRight: 2,
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 46,
          gap: 4,
        }}
      >
        <TextInput
          accessibilityLabel={browserCopy.findInPage}
          testID="Find in page input"
          placeholder={browserCopy.findInPagePlaceholder}
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          value={query}
          onChangeText={onQueryChange}
          maxLength={MAX_FIND_QUERY_LENGTH}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          onSubmitEditing={onNext}
          style={{
            flex: 1,
            minWidth: 0,
            height: 40,
            fontSize: 15,
            color: colors.text,
            paddingHorizontal: 0,
            paddingVertical: 6,
          }}
        />
        {summary ? (
          <Text
            testID="Find in page count"
            accessibilityLiveRegion="polite"
            style={{
              color: totalMatches === 0 && !pending ? colors.error : colors.muted,
              fontSize: 12,
              fontWeight: '600',
              fontVariant: ['tabular-nums'],
              paddingHorizontal: 4,
              flexShrink: 0,
            }}
          >
            {summary}
          </Text>
        ) : null}
        <IconButton
          label={browserCopy.previousMatch}
          icon="moveUp"
          disabled={stepDisabled}
          onPress={onPrevious}
        />
        <IconButton
          label={browserCopy.nextMatch}
          icon="moveDown"
          disabled={stepDisabled}
          onPress={onNext}
        />
        <IconButton label={browserCopy.closeFindInPage} icon="close" onPress={onClose} />
      </BrowserBarSurface>
    </View>
  )
}
