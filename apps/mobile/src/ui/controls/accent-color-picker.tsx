import { hexContrastRatio } from '@dovo/studio-core/code-themes'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../../runtime/preferences/app-preferences'
import {
  accentPalette,
  parseAccentColor,
  readableOn,
  withAccentColor,
} from '../../runtime/preferences/accent-color'
import { Text } from '../content/text'
import { useTheme } from '../theme'
import { Action } from './action'
import { Field } from './field'
import { Icon } from './icon'
import { SystemColorPicker } from './system-color-picker'

/** Picks one accent color and saves it on this phone. */
export function AccentColorPicker({ accentKey }: { accentKey: string }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { accentColors } = useMobilePreferences()
  const chosen = parseAccentColor(accentColors[accentKey] ?? '')
  const [typed, setTyped] = useState<string>()
  const save = (color: string | undefined) =>
    updateMobilePreferences({ accentColors: withAccentColor(accentColors, accentKey, color) })
  const pick = (color: string | undefined) => {
    setTyped(undefined)
    save(color)
  }
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={[styles.text, { fontWeight: '600' }]}>
        {uiText('Accent color')}
      </Text>
      <View
        accessibilityRole="radiogroup"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
      >
        {accentPalette.map(({ name, color }) => (
          <Pressable
            key={color}
            accessibilityRole="radio"
            accessibilityLabel={uiText(name)}
            accessibilityState={{ checked: chosen === color }}
            onPress={() => pick(color)}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: color,
              borderWidth: chosen === color ? 2 : 1,
              borderColor: chosen === color ? colors.text : colors.border,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            })}
          >
            {chosen === color && <Icon name="check" size={18} color={readableOn(color)} />}
          </Pressable>
        ))}
      </View>
      <SystemColorPicker
        label={uiText('Choose another color')}
        color={chosen}
        onChange={(value) => {
          const color = parseAccentColor(value)
          if (color) pick(color)
        }}
      />
      <Field
        label={uiText('Hex color')}
        value={typed ?? chosen ?? ''}
        placeholder={accentPalette[0]?.color}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={9}
        onChangeText={(text) => {
          setTyped(text)
          // Three digits are also the start of six, so the short form waits for the end of typing.
          const color = text.trim().replace('#', '').length >= 6 && parseAccentColor(text)
          if (color) save(color)
        }}
        onEndEditing={() => {
          const color = typed && parseAccentColor(typed)
          if (color) pick(color)
        }}
      />
      {!!typed && !parseAccentColor(typed) && (
        <Text style={styles.muted}>{uiText('Use a hex color such as #2f6fed.')}</Text>
      )}
      {chosen && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: chosen,
            }}
          >
            <Text style={{ color: readableOn(chosen), fontSize: 13, fontWeight: '600' }}>
              {uiText('Contrast {value0}:1', {
                value0: hexContrastRatio(readableOn(chosen), chosen),
              })}
            </Text>
          </View>
          <Action secondary label={uiText('Reset to default')} onPress={() => pick(undefined)} />
        </View>
      )}
    </View>
  )
}
