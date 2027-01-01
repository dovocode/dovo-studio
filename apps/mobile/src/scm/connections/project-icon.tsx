import { projectIcon, projectIconColor, projectIconInitials, type Repository } from '@dovo/protocol'
import { Image, View } from 'react-native'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function ProjectIcon({
  repository,
  size = 20,
  round = false,
}: {
  repository: Repository
  size?: number
  round?: boolean
}) {
  const { colors, mode, highContrast } = useTheme()
  const icon = projectIcon(repository)
  const color = projectIconColor(repository)
  const radius = round ? size / 2 : Math.max(5, Math.round(size * 0.28))
  return icon ? (
    <Image
      accessible={false}
      source={{ uri: icon }}
      style={{ width: size, height: size, borderRadius: radius }}
    />
  ) : (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: highContrast ? color : `${color}${mode === 'dark' ? '4d' : '24'}`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          color: highContrast ? colors?.onSaturated : colors?.text,
          fontSize: Math.max(9, Math.round(size * 0.38)),
          fontWeight: '600',
          letterSpacing: 0.2,
        }}
      >
        {projectIconInitials(repository)}
      </Text>
    </View>
  )
}
