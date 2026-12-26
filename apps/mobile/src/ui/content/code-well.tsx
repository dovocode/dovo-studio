import type { ReactNode } from 'react'
import { View } from 'react-native'
import { designTokens } from '@dovo/design'
import { useTheme } from '../theme'
import { Text } from './text'

/** One quiet inset for commands, diffs and output. It steps away from the surface behind it. */
export function CodeWell({ on, children }: { on: 'canvas' | 'card'; children: ReactNode }) {
  const { colors, highContrast } = useTheme()
  return (
    <View
      style={{
        minWidth: 0,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: designTokens.radius.control,
        borderWidth: highContrast ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: on === 'canvas' ? colors.surface : colors.background,
      }}
    >
      {children}
    </View>
  )
}

export function CodeText({ children, color }: { children: string; color?: string }) {
  const { colors, typography } = useTheme()
  return (
    <Text
      selectable
      style={{
        color: color ?? colors.text,
        fontFamily: typography?.monospaceFontFamily,
        fontSize: 12,
        lineHeight: 18,
      }}
    >
      {children}
    </Text>
  )
}

/** Added and removed lines keep their status colors without a second frame. */
export function DiffText({ children }: { children: string }) {
  const { colors } = useTheme()
  return children.split('\n').map((line, index) => (
    <CodeText
      key={index}
      color={
        line.startsWith('+') && !line.startsWith('+++')
          ? colors.success
          : line.startsWith('-') && !line.startsWith('---')
            ? colors.error
            : colors.text
      }
    >
      {line || ' '}
    </CodeText>
  ))
}
