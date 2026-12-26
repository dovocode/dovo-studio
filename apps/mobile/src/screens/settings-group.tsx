import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { designTokens } from '@dovo/design'
import { SettingsAnchor, SettingsSearchContext } from './settings-search'
import {
  Children,
  createContext,
  isValidElement,
  memo,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Text } from '../ui/content/text'
import { Switch } from '../ui/controls/switch'
import { Icon } from '../ui/controls/icon'
import { useSettingsTheme as useTheme } from './settings-theme'

const GroupContext = createContext(false)

/** Leading and trailing space for everything inside a settings card. */
export const settingsInset = 16
const settingsIconSlot = 24
const settingsIconGap = 12
/** Where row text starts, so separators line up with it. */
export const settingsTextInset = settingsInset + settingsIconSlot + settingsIconGap

/** Explanatory text inside a settings card, aligned with the rows around it. */
export function SettingsNote({
  children,
  alert = false,
}: {
  children: ReactNode
  alert?: boolean
}) {
  const { styles } = useTheme()
  return (
    <Text
      accessibilityRole={alert ? 'alert' : undefined}
      style={[
        alert ? styles.error : styles.muted,
        { paddingHorizontal: settingsInset, paddingVertical: 12 },
      ]}
    >
      {children}
    </Text>
  )
}

/** Pages may wrap a row in a plain view, for example to add a note below it. */
function startsWithRow(child: ReactNode): boolean {
  if (!isValidElement<{ children?: ReactNode }>(child)) return false
  if (child.type === SettingsRow) return true
  return child.type === View && startsWithRow(Children.toArray(child.props.children)[0])
}

export function SettingsGroup({
  title,
  description,
  footer,
  children,
  advanced = false,
  searchLabels = [],
}: {
  advanced?: boolean
  searchLabels?: readonly string[]
  title?: string
  description?: string
  footer?: string
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const target = useContext(SettingsSearchContext)
  const searchMatch =
    !!target &&
    (target === title ||
      uiText(target) === title ||
      searchLabels.some((label) => label === target || label === uiText(target)))
  const [expanded, setExpanded] = useState(searchMatch)
  useEffect(() => {
    if (searchMatch) setExpanded(true)
  }, [target, searchMatch])
  const open = !advanced || expanded

  return (
    <SettingsAnchor label={title}>
      <View style={{ gap: 8 }}>
        {advanced && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${open ? uiText('Hide') : uiText('Show')} ${title}`}
            accessibilityState={{ expanded: open }}
            onPress={() => setExpanded(!expanded)}
            style={{
              minHeight: 44,
              paddingHorizontal: settingsInset,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Text style={[styles.text, { flex: 1, fontSize: 13, fontWeight: '600' }]}>{title}</Text>
            <Icon name={open ? 'down' : 'next'} size={16} color={colors.muted} />
          </Pressable>
        )}
        {title && !advanced && (
          <Text
            accessibilityRole="header"
            style={[styles.caption, { paddingHorizontal: settingsInset }]}
          >
            {title}
          </Text>
        )}
        {description && (
          <Text style={[styles.muted, { paddingHorizontal: settingsInset }]}>{description}</Text>
        )}
        {open && (
          <View
            testID="Settings group"
            style={{
              borderRadius: designTokens.radius.card,
              backgroundColor: colors.surface,
              borderWidth: highContrast ? 1 : 0,
              borderColor: colors.border,
              overflow: 'hidden',
            }}
          >
            <GroupContext.Provider value>
              {Children.toArray(children).map((child, index) => (
                <View key={isValidElement(child) ? child.key : index}>
                  {index > 0 && (
                    <View
                      style={{
                        height: StyleSheet.hairlineWidth,
                        marginLeft: startsWithRow(child) ? settingsTextInset : settingsInset,
                        backgroundColor: colors.border,
                      }}
                    />
                  )}
                  {child}
                </View>
              ))}
            </GroupContext.Provider>
          </View>
        )}
        {footer && (
          <Text style={[styles.muted, { paddingHorizontal: settingsInset }]}>{footer}</Text>
        )}
      </View>
    </SettingsAnchor>
  )
}

export const SettingsRow = memo(function SettingsRow({
  title,
  subtitle,
  value,
  icon,
  tint,
  onPress,
  label,
  testID,
  mark,
  disabled = false,
  selected = false,
  last = false,
  compact = false,
}: {
  title: string
  subtitle?: string
  value?: string
  icon: ComponentProps<typeof Icon>['name']
  tint?: string
  onPress: () => void
  label?: string
  testID?: string
  /** Where the page saves, shown before the chevron. */
  mark?: {
    icon: ComponentProps<typeof Icon>['name']
    label: string
    accent?: boolean
    onPress?: () => void
  }
  disabled?: boolean
  selected?: boolean
  last?: boolean
  /** Navigation rows keep descriptions available to accessibility and search. */
  compact?: boolean
}) {
  const { colors, styles } = useTheme()
  const grouped = useContext(GroupContext)
  const { width, fontScale } = useWindowDimensions()
  const [contentWidth, setContentWidth] = useState<number | null>(null)
  const stacked = (!compact || fontScale >= 1.5) && (contentWidth ?? width) / fontScale < 360
  const iconColor = tint ?? (selected ? colors.accent : colors.muted)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', position: 'relative' }}>
      <Pressable
        testID={testID ?? label ?? title}
        accessibilityRole="button"
        accessibilityLabel={label ?? title}
        accessibilityValue={{ text: [value, subtitle, mark?.label].filter(Boolean).join('. ') }}
        accessibilityState={{ disabled, selected }}
        disabled={disabled}
        unstable_pressDelay={0}
        android_ripple={Platform.OS === 'android' ? { color: colors.selection } : undefined}
        onPress={onPress}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: settingsInset,
          gap: settingsIconGap,
          minHeight: subtitle && !compact ? 58 : 48,
          opacity: disabled ? 0.45 : 1,
          backgroundColor: pressed || selected ? colors.selection : 'transparent',
        })}
      >
        <View style={{ width: settingsIconSlot, alignItems: 'center' }}>
          <Icon name={icon} size={20} color={iconColor} />
        </View>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: subtitle && !compact ? 58 : 48,
            paddingVertical: compact ? 10 : 11,
            marginRight: settingsInset,
          }}
        >
          <View
            onLayout={({ nativeEvent }) => setContentWidth(nativeEvent.layout.width)}
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: stacked ? 'column' : 'row',
              alignItems: stacked ? 'stretch' : 'center',
              gap: stacked ? 4 : 8,
            }}
          >
            <View style={{ flex: stacked ? undefined : 1, minWidth: 0, gap: 2 }}>
              <Text style={[styles.text, { fontWeight: '500' }]}>{title}</Text>
              {subtitle && !compact && <Text style={styles.muted}>{subtitle}</Text>}
            </View>
            {value && (
              <Text
                numberOfLines={stacked ? undefined : 1}
                style={[
                  styles.text,
                  { color: colors.muted, flexShrink: 1, maxWidth: stacked ? undefined : '45%' },
                ]}
              >
                {value}
              </Text>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {selected && <Icon name="check" size={16} color={colors.accent} />}
            {mark &&
              (mark.onPress ? (
                <View style={{ width: 44 }} />
              ) : (
                <View accessibilityLabel={mark.label}>
                  <Icon name={mark.icon} size={13} color={colors.muted} />
                </View>
              ))}
            <Icon name="next" size={15} color={colors.muted} />
          </View>
        </View>
      </Pressable>
      {mark?.onPress && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={mark.label}
          unstable_pressDelay={0}
          onPress={mark.onPress}
          style={{
            position: 'absolute',
            right: 39,
            top: 0,
            bottom: 0,
            width: 44,
            minHeight: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={mark.icon} size={15} color={colors.muted} />
        </Pressable>
      )}
      {!last && !grouped && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: 0,
            left: settingsTextInset,
            right: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: colors.border,
          }}
        />
      )}
    </View>
  )
})

/** Native on/off control with room for larger text and a 44pt minimum touch target. */
export function SettingsSwitchRow(props: ComponentProps<typeof SettingsSwitchControl>) {
  return (
    <SettingsAnchor label={props.label}>
      <SettingsSwitchControl {...props} />
    </SettingsAnchor>
  )
}
function SettingsSwitchControl({
  label,
  value,
  onValueChange,
  disabled = false,
  first = false,
}: {
  label: string
  value: boolean
  onValueChange: (value: boolean) => void
  disabled?: boolean
  first?: boolean
}) {
  const { colors, styles } = useTheme()
  const { fontScale } = useWindowDimensions()
  const grouped = useContext(GroupContext)
  return (
    <Pressable
      // The labeled switch is the control. Grouping the row would hide its on or off state.
      accessible={false}
      disabled={disabled}
      unstable_pressDelay={0}
      android_ripple={Platform.OS === 'android' ? { color: colors.selection } : undefined}
      onPress={() => onValueChange(!value)}
      style={({ pressed }) => ({
        flexDirection: fontScale >= 1.5 ? 'column' : 'row',
        alignItems: fontScale >= 1.5 ? 'stretch' : 'center',
        gap: 12,
        paddingHorizontal: settingsInset,
        paddingVertical: 12,
        minHeight: 48,
        backgroundColor: pressed && !disabled ? colors.selection : 'transparent',
      })}
    >
      {!first && !grouped && (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 16,
            right: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: colors.border,
          }}
        />
      )}
      <Text style={[styles.text, { flexShrink: 1, flexGrow: 1, opacity: disabled ? 0.5 : 1 }]}>
        {label}
      </Text>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
      />
    </Pressable>
  )
}
