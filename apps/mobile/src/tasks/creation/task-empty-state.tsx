import type { ReactNode } from 'react'
import { View } from 'react-native'

/** The canvas of an unsent thread. The composer asks its question in the placeholder and its
 * context row names the project, so the canvas repeats neither. */
export function TaskEmptyState({
  startModes,
}: {
  startModes?: ReactNode
  /** Shown by the composer's context row and by the thread header. */
  projectName?: string
}) {
  return (
    <View
      testID="Thread start"
      style={{
        flex: startModes ? undefined : 1,
        width: '100%',
        alignItems: 'center',
        paddingHorizontal: 4,
      }}
    >
      {startModes}
    </View>
  )
}
