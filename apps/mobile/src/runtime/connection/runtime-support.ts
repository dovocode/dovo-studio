import { runtimeReachability, type RuntimeOverview } from '@dovo/protocol'
import type { useInterfaceText } from '@dovo/studio-core/interface-language'

type InterfaceTextLookup = ReturnType<typeof useInterfaceText>
type Connection = Pick<RuntimeOverview, 'connected' | 'error'>

/** Status of a computer that cannot take requests. It is offline only after a request failed. */
export function connectionStatusText(
  runtime: Connection,
  uiText: InterfaceTextLookup,
  offlineText = uiText('Offline'),
) {
  return runtimeReachability(runtime) === 'offline' ? offlineText : uiText('Connecting…')
}

/** A paired computer that never answered may still do so. Pairing it again would not help. */
export function isAwaitingWorkspace(runtime: Connection & { snapshot: unknown }) {
  return !runtime.snapshot && runtimeReachability(runtime) !== 'offline'
}

/** A missing capability means "update" only after a connected computer sent its workspace. */
export function unsupportedFeatureText(
  runtime: Connection & { snapshot: unknown },
  updateText: string,
  uiText: InterfaceTextLookup,
) {
  if (runtime.connected && runtime.snapshot) return updateText
  return connectionStatusText(runtime, uiText, uiText('This computer is offline.'))
}
