import { harnessIconData, harnessShortName, type HarnessIconProvider } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { SettingsGroup } from '../screens/settings-group'
import { AccentColorPicker } from '../ui/controls/accent-color-picker'
import { Text } from '../ui/content/text'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { providerAccentKey } from '../runtime/preferences/accent-color'
import { HarnessIcon } from './harness-icon'

const providers = Object.keys(harnessIconData) as HarnessIconProvider[]
const providerName = (provider: HarnessIconProvider) =>
  provider === 'antigravity' ? 'Antigravity' : harnessShortName({ provider })

/** The color of each provider badge in thread lists, pickers and mentions on this phone. */
export function ProviderAccentColors() {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [editing, setEditing] = useState<HarnessIconProvider>()
  return (
    <SettingsGroup
      title={uiText('Provider colors')}
      footer={uiText('These colors are saved on this phone.')}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', padding: 8, gap: 4 }}>
        {providers.map((provider) => (
          <Pressable
            key={provider}
            accessibilityRole="button"
            accessibilityLabel={uiText('Color for {value0}', { value0: providerName(provider) })}
            onPress={() => setEditing(provider)}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderRadius: 999,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <HarnessIcon provider={provider} size={22} />
            <Text style={styles.text}>{providerName(provider)}</Text>
          </Pressable>
        ))}
      </View>
      {editing && (
        <Sheet title={providerName(editing)} onClose={() => setEditing(undefined)}>
          <View style={{ gap: 16 }}>
            <HarnessIcon provider={editing} size={56} />
            <AccentColorPicker accentKey={providerAccentKey(editing)} />
          </View>
        </Sheet>
      )}
    </SettingsGroup>
  )
}
