import { createRuntimeClient, responses } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { HostPage } from './host-page'
import { RemoteDesktopPreferences } from './runtime-preferences'
import { DesktopViewer } from './desktop-viewer'
import { useSelectedWorkspace } from './workspace-selector'

function selectRemoteDesktopWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    agentWaitingForUnlock:
      store.snapshot?.cuaUnlockRecoverySupported === true
        ? (store.snapshot.remoteDesktopSession?.agentWaitingForUnlock ??
          store.snapshot.computerUseTasks?.some((task) => task.state === 'waiting_for_unlock'))
        : false,
    lockedUseActive: store.snapshot?.remoteDesktopSession?.lockedUseActive,
    connected: store.connected,
    connection: store.connection,
    remoteDesktopEnabled: store.snapshot?.remoteDesktopEnabled,
    remoteDesktopStreamSupported: store.snapshot?.remoteDesktopStreamSupported,
    remoteDesktopMultiDisplaySupported: store.snapshot?.remoteDesktopMultiDisplaySupported,
  }
}

export default function RemoteDesktopView({ entityId }: { entityId?: string }) {
  return (
    <HostPage
      initialRuntimeId={entityId}
      title="Remote desktop"
      description="Experimental access to this computer’s primary display through Cua Driver."
    >
      <RemoteDesktopPreferences />
      <RemoteDesktopViewer />
    </HostPage>
  )
}
export function RemoteDesktopViewer() {
  const {
    request,
    agentWaitingForUnlock,
    lockedUseActive,
    connected,
    connection,
    remoteDesktopEnabled,
    remoteDesktopStreamSupported,
    remoteDesktopMultiDisplaySupported,
  } = useSelectedWorkspace(selectRemoteDesktopWorkspace)
  if (remoteDesktopEnabled === undefined) return null
  return (
    <DesktopViewer
      request={request}
      agentWaitingForUnlock={agentWaitingForUnlock}
      lockedUseActive={lockedUseActive}
      connected={connected}
      enabled={remoteDesktopEnabled === true}
      multiDisplaySupported={remoteDesktopMultiDisplaySupported === true}
      unlockUrl={async (id) => {
        if (!connection) throw new Error('Computer offline')
        const ticket = await request('/api/remote-desktop/unlock-ticket', { id }, responses.ticket)
        return createRuntimeClient(connection).socketUrl('/ws/remote-desktop/unlock', ticket)
      }}
      streamUrl={
        remoteDesktopStreamSupported
          ? async (id) => {
              if (!connection) throw new Error('Computer offline')
              const ticket = await request(
                '/api/remote-desktop/stream-ticket',
                { id },
                responses.ticket,
              )
              return createRuntimeClient(connection).socketUrl('/ws/remote-desktop/stream', ticket)
            }
          : undefined
      }
    />
  )
}
