import { categoryColors } from '@dovo/design'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { changeTypeDistribution, type ChangeTypeFile, type FileKind } from '@dovo/protocol'
import { Pressable, View } from 'react-native'
import { useTheme } from '../theme'
import { Text } from './text'

export const changeCategories: { kind: FileKind; label: string; light: string; dark: string }[] = [
  {
    kind: 'normal',
    label: 'Code',
    light: categoryColors.light.normal,
    dark: categoryColors.dark.normal,
  },
  {
    kind: 'tests',
    label: 'Tests',
    light: categoryColors.light.tests,
    dark: categoryColors.dark.tests,
  },
  {
    kind: 'mocks',
    label: 'Mocks',
    light: categoryColors.light.mocks,
    dark: categoryColors.dark.mocks,
  },
  { kind: 'docs', label: 'Docs', light: categoryColors.light.docs, dark: categoryColors.dark.docs },
  {
    kind: 'generated',
    label: 'Generated',
    light: categoryColors.light.generated,
    dark: categoryColors.dark.generated,
  },
]

export function ChangeTypeIndicator({ kind }: { kind: FileKind }) {
  const { mode, colors } = useTheme()
  const category = changeCategories.find((category) => category.kind === kind)!
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={category.label}
      style={{
        width: 6,
        height: 6,
        borderRadius: 3,
        flexShrink: 0,
        backgroundColor: category[mode] || colors.muted,
      }}
    />
  )
}

export function ChangeTypeFilters({
  files,
  value,
  onChange,
  total,
  weightBy = 'files',
  showDistribution = true,
  subtleSelection = false,
}: {
  files: readonly ChangeTypeFile[]
  value?: FileKind
  onChange: (kind: FileKind | undefined) => void
  total?: number | null
  weightBy?: 'files' | 'lines'
  showDistribution?: boolean
  subtleSelection?: boolean
}) {
  const uiText = useInterfaceText()

  const { mode, colors, styles } = useTheme()
  const { counts, weights, unit, total: amount } = changeTypeDistribution(files, weightBy)
  return (
    <View style={{ gap: 2 }}>
      {showDistribution && !!files.length && (
        <View
          style={{ flexDirection: 'row', gap: 2 }}
          accessibilityLabel={
            unit === 'lines'
              ? uiText('Changed line distribution')
              : uiText('File type distribution')
          }
        >
          {changeCategories
            .filter(({ kind }) => (weights.get(kind) ?? 0) > 0)
            .map((category) => (
              <Pressable
                key={category.kind}
                accessibilityRole="button"
                accessibilityLabel={uiText('Filter {value0}: {value1} files{value2}', {
                  value0: category.label,
                  value1: counts.get(category.kind),
                  value2:
                    unit === 'lines'
                      ? `, ${weights.get(category.kind)} of ${amount} changed lines`
                      : '',
                })}
                accessibilityState={{ selected: value === category.kind }}
                onPress={() => onChange(value === category.kind ? undefined : category.kind)}
                style={{
                  flexGrow: weights.get(category.kind),
                  flexBasis: 0,
                  minWidth: unit === 'lines' ? 8 : 44,
                  minHeight: 44,
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: category[mode] || colors.muted,
                    opacity: value && value !== category.kind ? 0.3 : 1,
                  }}
                />
              </Pressable>
            ))}
        </View>
      )}
      <View
        accessibilityLabel={uiText('Change types')}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}
      >
        {[
          { kind: undefined, label: uiText('All'), count: files.length },
          ...changeCategories
            .filter(({ kind }) => counts.has(kind) || value === kind)
            .map((category) => ({
              ...category,
              count: counts.get(category.kind) ?? 0,
            })),
        ].map(({ kind, label, count }) => (
          <Pressable
            key={kind ?? 'all'}
            accessibilityRole="button"
            accessibilityLabel={`${label} ${count}`}
            accessibilityState={{ selected: value === kind }}
            onPress={() => onChange(value === kind ? undefined : kind)}
            style={{
              minHeight: 44,
              paddingHorizontal: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: value === kind ? colors.border : 'transparent',
              backgroundColor:
                value === kind && !subtleSelection ? colors.selection : 'transparent',
            }}
          >
            {value === kind && subtleSelection && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: 0,
                  right: 0,
                  borderRadius: 10,
                  backgroundColor: colors.accent,
                  opacity: 0.04,
                }}
              />
            )}
            {kind && <ChangeTypeIndicator kind={kind} />}
            <Text
              style={{
                color: colors.text,
                fontSize: 12,
                fontWeight: value === kind ? '600' : '400',
                fontVariant: ['tabular-nums'],
              }}
            >
              {label} {count}
            </Text>
          </Pressable>
        ))}
        {total != null && total > files.length && (
          <Text style={styles.muted}>
            <InterfaceText values={{ value0: files.length, value1: total }}>
              {'({value0} of {value1} files loaded)'}
            </InterfaceText>
          </Text>
        )}
      </View>
    </View>
  )
}
