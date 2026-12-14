import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  changeTypeDistribution,
  pullFileKind,
  type ChangeTypeFile,
  type FileKind,
} from '@dovo/protocol'
import {
  Box,
  CodeXml,
  FileText,
  FlaskConical,
  Settings,
  type LucideIcon,
} from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { Icon } from '../controls/icon'
import { Surface } from '../layout/surface'
import { designTokens } from '@dovo/design'
import { useTheme } from '../theme'
import { changeCategories } from './change-types'
import { Text } from './text'

const icons: Record<FileKind, LucideIcon> = {
  normal: CodeXml,
  tests: FlaskConical,
  mocks: Box,
  docs: FileText,
  generated: Settings,
}

/** A shared, controlled summary; callers retain ownership of their file navigation. */
export function ChangeSummary({
  files,
  total = files.length,
  expanded,
  onExpandedChange,
  value,
  onChange,
  actions,
  children,
  testID,
  accessibilityLabel,
}: {
  files: readonly ChangeTypeFile[]
  total?: number | null
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  value?: FileKind
  onChange: (kind: FileKind | undefined) => void
  actions?: ReactNode
  children?: ReactNode
  testID?: string
  accessibilityLabel?: string
}) {
  const uiText = useInterfaceText()

  const { colors, mode, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const distribution = changeTypeDistribution(files, 'lines')
  const categories = changeCategories.filter(
    ({ kind }) => distribution.counts.has(kind) || value === kind,
  )
  const multiCategory = categories.length > 1 || !!value
  const stats = (items: readonly ChangeTypeFile[]) => {
    const additions = items.flatMap((file) => (file.additions == null ? [] : [file.additions]))
    const deletions = items.flatMap((file) => (file.deletions == null ? [] : [file.deletions]))
    return {
      additions: additions.length ? additions.reduce((sum, value) => sum + value, 0) : null,
      deletions: deletions.length ? deletions.reduce((sum, value) => sum + value, 0) : null,
    }
  }
  const totals = stats(files)
  const statsHint = (amounts: ReturnType<typeof stats>, partial: boolean) => {
    const parts = [
      amounts.additions === null ? 'Additions unknown' : `${amounts.additions} additions`,
      amounts.deletions === null ? 'Deletions unknown' : `${amounts.deletions} deletions`,
    ]
    if (partial) parts.push('Available line counts only')
    return parts.join(', ')
  }
  const partialStats = files.some((file) => file.additions == null || file.deletions == null)
  const count = total ?? files.length
  const singleCategory = !multiCategory && categories.length === 1 ? categories[0] : undefined
  const bar = (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={uiText('{value0} distribution: {value1}', {
        value0:
          distribution.unit === 'lines'
            ? `${partialStats || (total != null && total > files.length) ? 'Available changed' : 'Changed'} line`
            : 'File type',
        value1: categories
          .map(
            ({ kind, label }) =>
              `${label} ${distribution.weights.get(kind) ?? 0} ${distribution.unit}`,
          )
          .join(', '),
      })}
      style={{
        flexDirection: 'row',
        height: 3.5,
        gap: 2,
        overflow: 'hidden',
        borderRadius: 999,
        marginHorizontal: 12,
      }}
    >
      {categories
        .filter(({ kind }) => (distribution.weights.get(kind) ?? 0) > 0)
        .map((category) => (
          <View
            key={category.kind}
            style={{
              flex: distribution.weights.get(category.kind),
              backgroundColor: category[mode],
              borderRadius: 999,
            }}
          />
        ))}
    </View>
  )
  return (
    <Surface
      style={{
        borderRadius: designTokens.radius.card,
        borderWidth: hairline,
        borderColor: colors.border,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}
      >
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={
            accessibilityLabel ??
            uiText('{value0} {value1} changed', {
              value0: count,
              value1: count === 1 ? 'file' : 'files',
            })
          }
          accessibilityHint={statsHint(
            totals,
            partialStats || (total != null && total > files.length),
          )}
          accessibilityState={{ expanded }}
          onPress={() => onExpandedChange(!expanded)}
          style={({ pressed }) => ({
            flex: 1,
            minWidth: 0,
            minHeight: 38,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 9,
            opacity: pressed ? 0.65 : 1,
          })}
        >
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 8,
              backgroundColor:
                mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Icon name="fileText" size={14} color={colors.muted} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.text,
                  fontSize: 13.5,
                  fontWeight: '600',
                  letterSpacing: -0.2,
                  flexShrink: 1,
                }}
              >
                <InterfaceText
                  values={{ value0: count, value1: count === 1 ? uiText('file') : uiText('files') }}
                >
                  {'{value0} {value1} changed'}
                </InterfaceText>
              </Text>
              {singleCategory && (
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.muted,
                    fontSize: 11.5,
                    fontWeight: '500',
                  }}
                >
                  · {singleCategory.label}
                </Text>
              )}
            </View>
            {(totals.additions !== null || totals.deletions !== null) && (
              <Text numberOfLines={1} style={{ fontSize: 12, fontVariant: ['tabular-nums'] }}>
                {totals.additions !== null && (
                  <Text style={{ color: colors.success, fontWeight: '500' }}>
                    +{totals.additions}
                  </Text>
                )}
                {totals.additions !== null && totals.deletions !== null ? '  ' : null}
                {totals.deletions !== null && (
                  <Text style={{ color: colors.error, fontWeight: '500' }}>
                    −{totals.deletions}
                  </Text>
                )}
                {partialStats || (total != null && total > files.length) ? (
                  <Text style={{ color: colors.muted }}>
                    <InterfaceText>{' · available stats'}</InterfaceText>
                  </Text>
                ) : null}
              </Text>
            )}
          </View>
          <Icon name={expanded ? 'down' : 'next'} size={14} color={colors.muted} />
        </Pressable>
        {actions}
      </View>
      {!!files.length && multiCategory && <View style={{ paddingBottom: 4 }}>{bar}</View>}
      {multiCategory && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            columnGap: 6,
            rowGap: expanded ? 0 : 6,
            paddingHorizontal: 12,
            paddingTop: expanded ? 2 : 4,
            paddingBottom: expanded ? 4 : 10,
          }}
        >
          {expanded && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${uiText('All')} ${files.length}`}
              accessibilityState={{ selected: !value }}
              onPress={() => onChange(undefined)}
              style={({ pressed }) => ({
                minHeight: 44,
                justifyContent: 'center',
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <View
                style={{
                  height: 28,
                  paddingHorizontal: 10,
                  borderRadius: 999,
                  borderWidth: !value ? hairline : 0,
                  borderColor: !value ? colors.accent : 'transparent',
                  backgroundColor: !value
                    ? colors.selection
                    : mode === 'dark'
                      ? 'rgba(255, 255, 255, 0.06)'
                      : 'rgba(15, 23, 42, 0.05)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Text
                  style={{
                    color: colors.text,
                    fontSize: 12,
                    fontWeight: !value ? '600' : '500',
                  }}
                >
                  {uiText('All')}
                </Text>
                <Text
                  style={{
                    color: !value ? colors.text : colors.muted,
                    fontSize: 11.5,
                    fontWeight: '500',
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {files.length}
                </Text>
              </View>
            </Pressable>
          )}
          {categories.map((category) => {
            const CategoryIcon = icons[category.kind]
            const categoryFiles = files.filter(
              (file) => (file.changeKind ?? pullFileKind(file)) === category.kind,
            )
            const categoryStats = stats(categoryFiles)
            const categoryPartial =
              categoryFiles.some((file) => file.additions == null || file.deletions == null) ||
              (total != null && total > files.length)
            const selected = value === category.kind
            const categoryCount = distribution.counts.get(category.kind) ?? 0
            const content = (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <CategoryIcon size={12} color={category[mode]} />
                {expanded && (
                  <Text
                    style={{
                      color: colors.text,
                      fontSize: 12,
                      fontWeight: selected ? '600' : '500',
                    }}
                  >
                    {category.label}
                  </Text>
                )}
                <Text
                  style={{
                    color: selected || !expanded ? colors.text : colors.muted,
                    fontSize: 11.5,
                    fontWeight: '500',
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {categoryCount}
                </Text>
                {expanded && categoryPartial && (
                  <Text style={{ color: colors.muted, fontSize: 11 }}>
                    <InterfaceText>{' · available'}</InterfaceText>
                  </Text>
                )}
              </View>
            )
            return expanded ? (
              <Pressable
                key={category.kind}
                accessibilityRole="button"
                accessibilityLabel={uiText('Filter {value0}: {value1} files', {
                  value0: category.label,
                  value1: categoryCount,
                })}
                accessibilityHint={statsHint(categoryStats, categoryPartial)}
                accessibilityState={{ selected }}
                onPress={() => onChange(selected ? undefined : category.kind)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  justifyContent: 'center',
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <View
                  style={{
                    height: 28,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    borderWidth: selected ? hairline : 0,
                    borderColor: selected ? colors.accent : 'transparent',
                    backgroundColor: selected
                      ? colors.selection
                      : mode === 'dark'
                        ? 'rgba(255, 255, 255, 0.06)'
                        : 'rgba(15, 23, 42, 0.05)',
                    flexDirection: 'row',
                    alignItems: 'center',
                  }}
                >
                  {content}
                </View>
              </Pressable>
            ) : (
              <View
                key={category.kind}
                accessible
                accessibilityLabel={uiText('{value0}, {value1} files', {
                  value0: category.label,
                  value1: categoryCount,
                })}
                accessibilityHint={statsHint(categoryStats, categoryPartial)}
                style={{
                  borderRadius: 999,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  backgroundColor:
                    mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)',
                }}
              >
                {content}
              </View>
            )
          })}
        </View>
      )}
      {total != null && total > files.length && (
        <Text style={[styles.muted, { fontSize: 11, paddingHorizontal: 12, paddingBottom: 8 }]}>
          <InterfaceText values={{ value0: files.length, value1: total }}>
            {'{value0} of {value1} files loaded'}
          </InterfaceText>
        </Text>
      )}
      {expanded && (
        <View>
          <View style={{ height: hairline, backgroundColor: colors.border, opacity: 0.7 }} />
          <View style={{ paddingHorizontal: 8, paddingVertical: 6, gap: 2 }}>{children}</View>
        </View>
      )}
    </Surface>
  )
}
