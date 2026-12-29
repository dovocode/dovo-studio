import { requireNativeView, requireOptionalNativeModule } from 'expo'
import { type ComponentType, type ReactNode } from 'react'
import { Platform, View, type ViewProps } from 'react-native'

export type KeyboardCommand = 'search' | 'newThread' | 'back' | 'jump'
type NativeProps = ViewProps & {
  enabledCommands: KeyboardCommand[]
  onCommand: (event: { nativeEvent: { command: KeyboardCommand } }) => void
  onJump: (event: { nativeEvent: { number: number } }) => void
  onJumpHold: (event: { nativeEvent: { held: boolean } }) => void
}

const module = Platform.OS === 'ios' ? requireOptionalNativeModule('DovoKeyboardCommands') : null
const NativeCommands: ComponentType<NativeProps> | null = module
  ? requireNativeView('DovoKeyboardCommands')
  : null

export function KeyboardCommands({
  children,
  enabledCommands,
  onCommand,
  onJump,
  onJumpHold,
}: {
  children: ReactNode
  enabledCommands: KeyboardCommand[]
  onCommand: (command: KeyboardCommand) => void
  onJump: (number: number) => void
  onJumpHold: (held: boolean) => void
}) {
  if (!NativeCommands) return <View style={{ flex: 1 }}>{children}</View>
  return (
    <NativeCommands
      style={{ flex: 1 }}
      enabledCommands={enabledCommands}
      onCommand={(event) => onCommand(event.nativeEvent.command)}
      onJump={(event) => onJump(event.nativeEvent.number)}
      onJumpHold={(event) => onJumpHold(event.nativeEvent.held)}
    >
      {children}
    </NativeCommands>
  )
}
