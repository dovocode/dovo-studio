import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { designTokens } from '@dovo/design'
import { useApplicationState } from '../../runtime/state/application-state'
import { Icon, type IconName } from './icon'
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Text } from '../content/text'
import { useTheme } from '../theme'
import { AppScrollView as ScrollView } from '../layout/scroll'
import { Sheet, useInsideSheet } from '../layout/sheet'
import { SearchField } from './field'
import { ChoiceMenu } from './choice-menu'
export type ChoiceProps = {
  label: string
  value: string
  selectedLabel?: string
  items: Array<{
    id: string
    name: string
    icon?: IconName
    disabled?: boolean
  }>
  onChange: (value: string) => void
  hideLabel?: boolean
  disabled?: boolean
  compact?: boolean
  /** Compact hairline pill trigger for inline toolbars. */
  pill?: boolean
  /** A flat, smaller value that can still wrap in settings. */
  quiet?: boolean
  /** Align a settings value against the trailing edge of a horizontal row. */
  alignValue?: 'leading' | 'trailing'
  row?: boolean
}
export function Choice({
  label,
  value,
  selectedLabel,
  items,
  onChange,
  disabled = false,
  hideLabel = false,
  compact = false,
  pill = false,
  quiet = false,
  alignValue = 'leading',
  row = false,
}: ChoiceProps) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : StyleSheet.hairlineWidth

  const [open, setOpen] = useApplicationState(false),
    [search, setSearch] = useApplicationState('')
  const { width, height, fontScale } = useWindowDimensions()
  const insideSheet = useInsideSheet()
  const selected = items.find((item) => item.id === value)
  const horizontal = row && fontScale < 1.5 && width / fontScale >= 360
  const compactControl = compact || horizontal
  const searchField = items.length > 6 && (
    <SearchField
      label={uiText('Search {value0}', { value0: label.toLowerCase() })}
      value={search}
      onChangeText={setSearch}
      placeholder={uiText('Search…')}
      clearButtonMode="while-editing"
    />
  )
  const filtered = items.filter((item) =>
    `${item.name} ${item.id}`.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const optionRows = (
    <>
      {filtered.map((item) => (
        <Pressable
          key={item.id}
          testID={`Choose ${item.name}`}
          accessibilityRole="button"
          accessibilityState={{
            selected: item.id === value,
            disabled: disabled || item.disabled,
          }}
          disabled={disabled || item.disabled}
          style={({ pressed }) => [
            styles.row,
            {
              minHeight: 48,
              flexWrap: 'nowrap',
              padding: 12,
              opacity: disabled || item.disabled ? 0.45 : 1,
              backgroundColor: pressed || item.id === value ? colors.selection : undefined,
              borderRadius: 8,
            },
          ]}
          onPress={() => {
            onChange(item.id)
            setOpen(false)
          }}
        >
          {item.icon && <Icon name={item.icon} size={18} />}
          <Text
            style={[
              styles.text,
              {
                flex: 1,
                minWidth: 0,
              },
            ]}
          >
            {item.name}
          </Text>
          {item.id === value && <Icon name="check" size={17} color={colors.accent} />}
        </Pressable>
      ))}
      {!filtered.length && (
        <Text style={styles.muted}>
          <InterfaceText>{'No matching options.'}</InterfaceText>
        </Text>
      )}
    </>
  )
  return (
    <View
      style={{
        gap: row ? 0 : 4,
      }}
    >
      <View
        style={
          row
            ? {
                flexDirection: horizontal ? 'row' : 'column',
                alignItems: horizontal ? 'center' : 'stretch',
                backgroundColor: colors.surface,
                borderRadius: designTokens.radius.control,
                paddingLeft: 14,
                paddingRight: 8,
                paddingTop: horizontal ? 0 : 10,
              }
            : {
                gap: 4,
              }
        }
      >
        {!hideLabel && (
          <Text
            style={
              row
                ? [
                    styles.text,
                    {
                      flexShrink: 1,
                      flexBasis: horizontal ? '38%' : undefined,
                      paddingRight: 8,
                      fontSize: 16,
                    },
                  ]
                : styles.muted
            }
          >
            {label}
          </Text>
        )}
        <View
          style={
            row
              ? {
                  flex: horizontal ? 1 : undefined,
                  minWidth: 0,
                }
              : undefined
          }
        >
          {Platform.OS === 'ios' && items.length > 0 && items.length <= 12 ? (
            <ChoiceMenu
              {...{
                label,
                value,
                selectedLabel,
                items,
                onChange,
                disabled,
              }}
              compact={compactControl}
              pill={pill}
              quiet={quiet}
              alignValue={alignValue}
            />
          ) : (
            <View
              style={{
                borderRadius: pill ? 9 : designTokens.radius.control,
                borderWidth: pill ? hairline : 0,
                borderColor: colors.border,
                backgroundColor: pill
                  ? colors.surface
                  : compactControl || quiet
                    ? undefined
                    : colors.surface,
                opacity: disabled ? 0.45 : 1,
              }}
            >
              <Pressable
                testID={label}
                accessibilityLabel={label}
                accessibilityRole="button"
                accessibilityValue={{
                  text: items.find((item) => item.id === value)?.name ?? selectedLabel ?? value,
                }}
                accessibilityState={{
                  disabled,
                  expanded: open && !disabled,
                }}
                disabled={disabled}
                onPress={() => {
                  setSearch('')
                  setOpen((value) => !value)
                }}
                style={({ pressed }) => [
                  styles.row,
                  {
                    paddingHorizontal: pill ? 10 : quiet ? 0 : compactControl ? 4 : 12,
                    paddingVertical: pill ? 6 : compactControl || quiet ? 8 : 12,
                    minHeight: pill ? 34 : 44,
                    flexWrap: 'nowrap',
                    borderRadius: pill ? 9 : designTokens.radius.control,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  },
                ]}
              >
                {selected?.icon && (
                  <Icon
                    name={selected.icon}
                    size={pill ? 14 : 18}
                    color={
                      pill ? colors.text : compactControl || quiet ? colors.accent : colors.text
                    }
                  />
                )}
                <Text
                  numberOfLines={pill || (compactControl && !quiet) ? 1 : undefined}
                  style={[
                    styles.text,
                    {
                      flex: 1,
                      minWidth: 0,
                      fontSize: pill ? 13 : compactControl || quiet ? 15 : 17,
                      lineHeight: pill ? 17 : undefined,
                      fontWeight: pill ? '500' : undefined,
                      color: pill
                        ? colors.text
                        : compactControl || quiet
                          ? colors.accent
                          : colors.text,
                      textAlign: alignValue === 'trailing' ? 'right' : 'left',
                    },
                  ]}
                >
                  {items.find((item) => item.id === value)?.name ??
                    selectedLabel ??
                    (value || uiText('Choose…'))}
                </Text>
                <Icon name="down" size={pill ? 11 : 13} color={colors.muted} />
              </Pressable>
            </View>
          )}
        </View>
      </View>
      {open &&
        !disabled &&
        (insideSheet ? (
          <View
            style={{
              gap: 8,
              paddingTop: 8,
            }}
          >
            {searchField}
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              style={{
                flexGrow: 0,
                flexShrink: 0,
                maxHeight: 320,
                height: items.length > 6 ? Math.min(320, height * 0.4) : undefined,
              }}
            >
              {optionRows}
            </ScrollView>
          </View>
        ) : (
          <Sheet size={searchField ? 'full' : 'half'} title={label} onClose={() => setOpen(false)}>
            {searchField}
            {optionRows}
          </Sheet>
        ))}
    </View>
  )
}

const segmentTrack = 34

/** A few exclusive values in one quiet row: a hairline track and a tinted fill on the selected
 * value. Each segment keeps a full touch target around the shorter track. */
export function SegmentedChoice<Id extends string>({
  label,
  value,
  items,
  onChange,
  role = 'tab',
  disabled = false,
}: {
  label: string
  value: Id
  items: ReadonlyArray<{
    id: Id
    name: string
    /** The full name, when the segment shows a shorter one to fit. */
    accessibilityLabel?: string
    icon?: IconName
    count?: number
    disabled?: boolean
  }>
  onChange: (value: Id) => void
  /** Tabs switch what the screen shows. Radios set a value. */
  role?: 'tab' | 'radio'
  disabled?: boolean
}) {
  const { colors, highContrast } = useTheme()
  return (
    <View
      accessibilityRole={role === 'tab' ? 'tablist' : 'radiogroup'}
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: designTokens.touchTarget,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: (designTokens.touchTarget - segmentTrack) / 2,
          height: segmentTrack,
          borderRadius: designTokens.radius.control,
          borderWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
          borderColor: colors.border,
        }}
      />
      {items.map((item) => {
        const selected = item.id === value
        const locked = disabled || !!item.disabled
        return (
          <Pressable
            key={item.id}
            testID={item.name}
            accessibilityRole={role}
            accessibilityLabel={item.accessibilityLabel ?? item.name}
            accessibilityValue={item.count === undefined ? undefined : { text: String(item.count) }}
            accessibilityState={
              role === 'tab'
                ? { selected, disabled: locked }
                : { checked: selected, disabled: locked }
            }
            disabled={locked}
            onPress={() => {
              if (!selected) onChange(item.id)
            }}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: designTokens.touchTarget,
              justifyContent: 'center',
              paddingHorizontal: 3,
            }}
          >
            {({ pressed }) => (
              <View
                style={{
                  height: segmentTrack - 6,
                  borderRadius: designTokens.radius.control - 3,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  paddingHorizontal: 8,
                  backgroundColor: selected || pressed ? colors.selection : 'transparent',
                  opacity: item.disabled && !disabled ? 0.45 : 1,
                }}
              >
                {item.icon && (
                  <Icon
                    name={item.icon}
                    size={13}
                    color={selected ? colors.accent : colors.muted}
                  />
                )}
                <Text
                  numberOfLines={1}
                  style={{
                    flexShrink: 1,
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: selected ? '600' : '500',
                    color: selected ? colors.text : colors.muted,
                  }}
                >
                  {item.name}
                </Text>
                {item.count !== undefined && (
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 18,
                      color: colors.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {item.count}
                  </Text>
                )}
              </View>
            )}
          </Pressable>
        )
      })}
    </View>
  )
}
