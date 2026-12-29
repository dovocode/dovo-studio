import { View } from 'react-native'
import type { ArtifactReference } from '@dovo/protocol'
import { Icon, type IconName } from '../controls/icon'
import { useTheme } from '../theme'

const presentation = {
  markdown: 'artifact',
  mdx: 'artifact',
  html: 'web',
  svg: 'preview',
  code: 'code',
} satisfies Record<ArtifactReference['format'], IconName>

export function ArtifactFormatIcon({
  format,
  size = 44,
}: {
  format: ArtifactReference['format']
  size?: 28 | 44 | 64
}) {
  const { colors } = useTheme()
  const icon = presentation[format]
  const color = {
    markdown: colors.warning,
    mdx: colors.accent,
    html: colors.syntaxFunction,
    svg: colors.syntaxKeyword,
    code: colors.success,
  }[format]
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size === 64 ? 16 : size === 44 ? 12 : 8,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: `${color}12`,
      }}
    >
      <Icon name={icon} color={color} size={size === 64 ? 28 : size === 44 ? 22 : 16} />
    </View>
  )
}
