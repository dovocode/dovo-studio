import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createContext, useContext } from 'react'
import type { ChatImageSource } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { IconButton } from '../../ui/controls/icon-button'

const selectConnected = (runtime: Runtime) => runtime.connected

export const ChatImageEditContext = createContext<{
  edit: (source: ChatImageSource, label: string) => Promise<void>
  busy: boolean
  disabled: boolean
} | null>(null)

export function EditChatImage({
  source,
  label,
  onEdit,
  bordered = false,
}: {
  source: ChatImageSource
  label: string
  onEdit?: () => void
  bordered?: boolean
}) {
  const uiText = useInterfaceText()

  const context = useContext(ChatImageEditContext)
  const connected = useSelectedRuntime(runtimeProvider, selectConnected)
  if (!context) return null
  return (
    <IconButton
      icon="edit"
      variant={bordered ? 'bordered' : 'plain'}
      label={uiText('Edit and attach {value0}', { value0: label })}
      disabled={!connected || context.disabled || context.busy}
      onPress={() => {
        onEdit?.()
        void context.edit(source, label)
      }}
    />
  )
}
