import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useDeferredValue, useMemo, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native'
import type { ReviewGroup, FileTreeEntry } from '@dovo/protocol'
import { MobileFileTree, MobileFileTypeIcon } from '../../ui/content/file-tree'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { SearchField } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { IconButton } from '../../ui/controls/icon-button'
import { Switch } from '../../ui/controls/switch'
import { SafeModal } from '../../ui/layout/safe-modal'
import { useTheme } from '../../ui/theme'
import {
  computeFileReviewProgress,
  nextReviewTargetAfterViewed,
} from '../../screens/mobile-refinements'
export type ReviewListFile = FileTreeEntry & { viewed: boolean }
export function MobileFileReview({
  files,
  groups,
  selected,
  onSelect,
  onViewed,
  related,
  onRelatedChange,
  disabled = false,
  busy = false,
  navigationDisabled = false,
  error = '',
  onRetry,
  wrapLines,
  onWrapLinesChange,
  onOptions,
}: {
  files: ReviewListFile[]
  groups: ReviewGroup[]
  selected: string
  onSelect: (path: string) => void
  onViewed: (viewed: boolean) => void
  related: boolean
  onRelatedChange: (value: boolean) => void
  disabled?: boolean
  busy?: boolean
  navigationDisabled?: boolean
  error?: string
  onRetry: () => void
  wrapLines?: boolean
  onWrapLinesChange?: (value: boolean) => void
  onOptions?: () => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [unviewed, setUnviewed] = useState(false)
  const filter = useDeferredValue(query.trim().toLowerCase())
  const filtered = useMemo(
    () =>
      files.filter(
        (file) => (!unviewed || !file.viewed) && file.path.toLowerCase().includes(filter),
      ),
    [files, filter, unviewed],
  )
  const index = files.findIndex((file) => file.path === selected)
  const file = files[index]
  const changed = file?.changedSinceViewed
  const changedLabel = uiText('Changed since viewed')
  const nextUnviewed = [...files.slice(index + 1), ...files.slice(0, index)].find(
    (file) => !file.viewed,
  )
  const reviewProgress = useMemo(() => computeFileReviewProgress(files), [files])
  const nextAfterViewedPath = useMemo(
    () => (file ? nextReviewTargetAfterViewed(files, file.path) : null),
    [files, file],
  )
  const select = (path: string) => {
    if (!navigationDisabled) {
      onSelect(path)
      setOpen(false)
    }
  }
  const navIconButton = (
    label: string,
    icon: 'back' | 'next' | 'moveDown' | 'more',
    isDisabled: boolean,
    onPress: () => void,
  ) => (
    <Pressable
      testID={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 36,
        height: 44,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.selection : 'transparent',
        opacity: isDisabled ? 0.35 : 1,
      })}
    >
      <Icon name={icon} size={15} color={colors.text} />
    </Pressable>
  )
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: 10,
        borderWidth: hairline,
        borderColor: colors.border,
        overflow: 'hidden',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Browse changed files')}
        accessibilityValue={{ text: `${file?.path ?? ''}. ${index + 1} of ${files.length}` }}
        disabled={navigationDisabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          minHeight: 38,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 4,
          backgroundColor: pressed ? colors.selection : 'transparent',
          opacity: navigationDisabled ? 0.5 : 1,
        })}
      >
        {file && <MobileFileTypeIcon path={file.path} />}
        <Text
          numberOfLines={1}
          ellipsizeMode="head"
          style={{
            color: colors.text,
            fontSize: 13,
            lineHeight: 17,
            fontWeight: '600',
            flex: 1,
            minWidth: 0,
          }}
        >
          {file?.path ?? uiText('Browse changed files')}
        </Text>
        {file?.additions !== undefined && (
          <Text
            numberOfLines={1}
            style={{
              color: colors.success,
              fontSize: 12,
              fontWeight: '500',
              fontVariant: ['tabular-nums'],
              flexShrink: 0,
            }}
          >
            +{file.additions}
          </Text>
        )}
        {file?.deletions !== undefined && (
          <Text
            numberOfLines={1}
            style={{
              color: colors.error,
              fontSize: 12,
              fontWeight: '500',
              fontVariant: ['tabular-nums'],
              flexShrink: 0,
            }}
          >
            −{file.deletions}
          </Text>
        )}
        <View
          style={{
            borderRadius: 999,
            backgroundColor: colors.elevated ?? colors.background,
            paddingHorizontal: 6,
            paddingVertical: 2,
            flexShrink: 0,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: colors.muted,
              fontSize: 12,
              lineHeight: 16,
              fontVariant: ['tabular-nums'],
            }}
          >
            {index >= 0 ? `${index + 1}/${files.length}` : files.length}
          </Text>
        </View>
        <Icon name="down" size={11} color={colors.muted} />
      </Pressable>
      {reviewProgress.totalCount > 0 && (
        <View style={{ paddingHorizontal: 10, paddingBottom: 5, gap: 4 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text style={{ color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}>
              {uiText('{value0} of {value1} viewed', {
                value0: reviewProgress.viewedCount,
                value1: reviewProgress.totalCount,
              })}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}>
              {reviewProgress.percent}%
            </Text>
          </View>
          <View
            style={{
              height: 3,
              borderRadius: 999,
              backgroundColor: colors.border,
              overflow: 'hidden',
            }}
          >
            <View
              style={{
                height: 3,
                width: `${reviewProgress.percent}%`,
                backgroundColor: colors.accent,
                borderRadius: 999,
              }}
            />
          </View>
        </View>
      )}
      <View style={{ height: hairline, backgroundColor: colors.border }} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 4,
          paddingHorizontal: 8,
          minHeight: 44,
        }}
      >
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={uiText('File viewed')}
          accessibilityHint={changed ? changedLabel : undefined}
          accessibilityState={{
            checked: file?.viewed ?? false,
            disabled: disabled || busy || !file,
            busy,
          }}
          disabled={disabled || busy || !file}
          onPress={() => onViewed(!file?.viewed)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            minHeight: 44,
            paddingHorizontal: 6,
            borderRadius: 10,
            backgroundColor: pressed ? colors.selection : 'transparent',
            opacity: disabled || busy || !file ? 0.45 : 1,
          })}
        >
          <Icon
            name={file?.viewed ? 'checkCircle' : 'circle'}
            size={16}
            color={file?.viewed ? colors.accent : colors.muted}
          />
          <View style={{ position: 'relative' }}>
            <Text
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ opacity: 0, fontSize: 12 }}
            >
              {uiText('Saving…')}
            </Text>
            <Text
              accessibilityLiveRegion="polite"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                color: file?.viewed ? colors.accent : colors.muted,
                fontSize: 12,
                fontWeight: file?.viewed ? '600' : '500',
              }}
            >
              {busy ? uiText('Saving…') : uiText('Viewed')}
            </Text>
          </View>
        </Pressable>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            maxWidth: '100%',
            gap: 0,
            alignItems: 'center',
          }}
        >
          {!file?.viewed && nextAfterViewedPath && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Mark reviewed and continue')}
              disabled={disabled || busy || navigationDisabled}
              onPress={() => {
                onViewed(true)
                select(nextAfterViewedPath)
              }}
              style={({ pressed }) => ({
                minHeight: 32,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                borderWidth: hairline,
                borderColor: colors.accent,
                backgroundColor: pressed
                  ? colors.selection
                  : (colors.elevated ?? colors.background),
                justifyContent: 'center',
                opacity: disabled || busy || navigationDisabled ? 0.45 : 1,
                marginRight: 4,
              })}
            >
              <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
                {`${uiText('Viewed')} · ${uiText('Next')}`}
              </Text>
            </Pressable>
          )}
          {navIconButton(uiText('Previous file'), 'back', navigationDisabled || index <= 0, () => {
            const file = files[index - 1]
            if (file) select(file.path)
          })}
          {navIconButton(
            uiText('Next file'),
            'next',
            navigationDisabled || index < 0 || index >= files.length - 1,
            () => {
              const file = files[index + 1]
              if (file) select(file.path)
            },
          )}
          {navIconButton(
            uiText('Next unviewed'),
            'moveDown',
            navigationDisabled || !nextUnviewed,
            () => {
              if (nextUnviewed) select(nextUnviewed.path)
            },
          )}
          {wrapLines !== undefined && onWrapLinesChange && (
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel={uiText('Wrap diff lines')}
              accessibilityState={{ checked: wrapLines }}
              onPress={() => onWrapLinesChange(!wrapLines)}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 44,
                paddingLeft: 2,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 22,
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <View
                style={{
                  minHeight: 28,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 999,
                  borderWidth: hairline,
                  borderColor: wrapLines ? colors.accent : colors.border,
                  backgroundColor: wrapLines
                    ? colors.selection
                    : (colors.elevated ?? colors.background),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 15,
                    fontWeight: '600',
                    color: wrapLines ? colors.accent : colors.muted,
                  }}
                >
                  <InterfaceText>{'Wrap'}</InterfaceText>
                </Text>
              </View>
            </Pressable>
          )}
          {onOptions && navIconButton(uiText('File actions'), 'more', false, onOptions)}
        </View>
      </View>
      {changed && (
        <View style={{ paddingHorizontal: 10, paddingBottom: 6 }}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.warning, fontSize: 12 }}>
            {changedLabel}
          </Text>
        </View>
      )}
      {!!error && (
        <View style={{ paddingHorizontal: 10, paddingBottom: 6 }}>
          <Text style={styles.error}>{error}</Text>
          <Action secondary label={uiText('Retry viewed progress')} onPress={onRetry} />
        </View>
      )}
      <SafeModal
        visible={open}
        animationType="slide"
        onRequestClose={() => setOpen(false)}
        contentStyle={{ paddingTop: 12, paddingHorizontal: 16 }}
      >
        <KeyboardAvoidingView
          style={{ flex: 1, gap: 10 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <Text
              accessibilityRole="header"
              style={{ color: colors.text, fontSize: 20, fontWeight: '600' }}
            >
              <InterfaceText>{'Changed files'}</InterfaceText>
            </Text>
            <IconButton
              label={uiText('Close')}
              icon="close"
              variant="bordered"
              onPress={() => setOpen(false)}
            />
          </View>
          <Text style={styles.muted}>
            <InterfaceText
              values={{ value0: files.filter((file) => file.viewed).length, value1: files.length }}
            >
              {'{value0} of {value1} viewed'}
            </InterfaceText>
          </Text>
          <SearchField
            label={uiText('Search changed files')}
            placeholder={uiText('Search files…')}
            value={query}
            onChangeText={setQuery}
          />
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            {groups.some((group) => group.basis === 'feature') && (
              <Action
                secondary
                label={related ? uiText('Features') : uiText('Folders')}
                onPress={() => onRelatedChange(!related)}
              />
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={styles.muted}>
                <InterfaceText>{'Unviewed only'}</InterfaceText>
              </Text>
              <Switch
                accessibilityLabel={uiText('Unviewed only')}
                value={unviewed}
                onValueChange={setUnviewed}
              />
            </View>
          </View>
          {!filtered.length ? (
            <Text style={styles.muted}>
              {unviewed && !filter ? uiText('All files viewed.') : uiText('No matching files.')}
            </Text>
          ) : (
            <MobileFileTree
              files={filtered}
              groups={groups}
              related={related}
              search={filter}
              selected={selected}
              onSelect={select}
              disabled={navigationDisabled}
            />
          )}
        </KeyboardAvoidingView>
      </SafeModal>
    </View>
  )
}
