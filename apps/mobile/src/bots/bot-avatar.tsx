import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Image, View } from 'react-native'
import { botAccentKey, useAccentColor } from '../runtime/preferences/accent-color'
import { Icon } from '../ui/controls/icon'
import { useTheme } from '../ui/theme'

export function BotAvatar({
  botId,
  avatar,
  name,
  size = 56,
  round = false,
}: {
  /** Shows the accent color chosen for this Bot. */
  botId?: string
  avatar?: string
  name: string
  size?: number
  round?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors } = useTheme()
  const accent = useAccentColor(botId && botAccentKey(botId))
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : size * 0.28,
        overflow: 'hidden',
        backgroundColor: accent?.background ?? colors.surface,
        borderWidth: accent ? 2 : 1,
        borderColor: accent?.background ?? colors.border,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {avatar ? (
        <Image
          source={{ uri: avatar }}
          accessibilityLabel={uiText('{value0} avatar', { value0: name })}
          style={{ width: size, height: size }}
        />
      ) : (
        <Icon name="bot" size={size * 0.48} color={accent?.foreground ?? colors.muted} />
      )}
    </View>
  )
}
