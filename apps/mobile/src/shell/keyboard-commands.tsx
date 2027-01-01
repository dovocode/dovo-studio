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

type HardwareKeyEvent = {
  key?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

/** Resolve hardware keyboard commands for Android tablets, DeX, Chromebooks, and web fallback (#37). */
export function resolveHardwareKeyCommand(
  event: HardwareKeyEvent,
  enabledCommands: readonly KeyboardCommand[],
): { kind: 'command'; command: KeyboardCommand } | { kind: 'jump'; number: number } | null {
  const key = event.key?.toLowerCase() ?? ''
  const mod = Boolean(event.ctrlKey || event.metaKey)
  if (mod && !event.altKey && !event.shiftKey) {
    if (key === 'k' && enabledCommands.includes('search')) {
      return { kind: 'command', command: 'search' }
    }
    if (key === 'n' && enabledCommands.includes('newThread')) {
      return { kind: 'command', command: 'newThread' }
    }
    if (/^[1-9]$/.test(key) && enabledCommands.includes('jump')) {
      return { kind: 'jump', number: Number(key) }
    }
  }
  if (
    (key === 'escape' || (event.altKey && key === 'arrowleft')) &&
    enabledCommands.includes('back')
  ) {
    return { kind: 'command', command: 'back' }
  }
  return null
}

// Enable native hardware keyboard commands on both iOS (iPadOS) and Android (tablets, DeX, Chromebooks).
const module =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule('DovoKeyboardCommands')
    : null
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
  if (!NativeCommands) {
    const fallbackProps =
      Platform.OS === 'android' || Platform.OS === 'web'
        ? ({
            onKeyDown: (event: { nativeEvent?: HardwareKeyEvent; preventDefault?: () => void }) => {
              const resolved = resolveHardwareKeyCommand(
                event.nativeEvent ?? (event as unknown as HardwareKeyEvent),
                enabledCommands,
              )
              if (!resolved) return
              event.preventDefault?.()
              if (resolved.kind === 'jump') onJump(resolved.number)
              else onCommand(resolved.command)
            },
          } as Record<string, unknown>)
        : {}
    return (
      <View style={{ flex: 1 }} {...fallbackProps}>
        {children}
      </View>
    )
  }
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
