import { View } from 'react-native'
import { Icon } from '../ui/controls/icon'
import { useTheme } from '../ui/theme'

const icons = { thread: 'chat', browser: 'web', terminal: 'terminal' } as const

export function WorkspaceTypeBadge({ kind }: { kind: keyof typeof icons }) {
  const { colors } = useTheme()
  return (
    <View
      accessible={false}
      pointerEvents="none"
      testID={`Workspace type badge ${kind}`}
      style={{
        position: 'absolute',
        bottom: -6,
        right: -6,
        width: 16,
        height: 16,
        borderRadius: 5,
        // The ring in the list background keeps the badge apart from the icon it overlaps.
        borderWidth: 1.5,
        borderColor: colors.background,
        backgroundColor: colors.elevated,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icons[kind]} size={10} color={colors.text} />
    </View>
  )
}
