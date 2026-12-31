import { useEffect, useRef, useState } from 'react'
import { createRuntimeClient, responses } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { BotComputerToolbar } from './bot-computer/bot-computer-toolbar'
import {
  captureThumbnail,
  liveThumbnailKey,
  rememberLiveThumbnail,
} from './bot-computer/live-thumbnails'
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
    botDesktopSupported: store.snapshot?.botDesktopSupported,
    sessionDesktopsSupported: store.snapshot?.sessionDesktopsSupported,
    remoteDesktopEnabled: store.snapshot?.remoteDesktopEnabled,
    remoteDesktopStreamSupported: store.snapshot?.remoteDesktopStreamSupported,
    remoteDesktopMultiDisplaySupported: store.snapshot?.remoteDesktopMultiDisplaySupported,
    runtimeId: store.snapshot?.runtimeId ?? store.activeRuntimeId,
  }
}

const hiDpiStorageKey = 'dovo.bot-computer-hidpi.v1'
function readHiDpi() {
  try {
    return globalThis.localStorage?.getItem(hiDpiStorageKey) === 'true'
  } catch {
    return false
  }
}
function useHiDpi() {
  const [hiDpi, setHiDpi] = useState(readHiDpi)
  return [
    hiDpi,
    (next: boolean) => {
      setHiDpi(next)
      try {
        globalThis.localStorage?.setItem(hiDpiStorageKey, String(next))
      } catch {
        // The choice still applies until this window closes.
      }
    },
  ] as const
}

/** Keep a small still of the visible Bot screen for Live views. */
function useDesktopThumbnail(runtimeId: string | null | undefined, botId: string | undefined) {
  const viewer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!botId) return
    const timer = setInterval(() => {
      const screen = viewer.current?.querySelector<HTMLImageElement>('img[data-desktop-frame]')
      const image = screen && !document.hidden ? captureThumbnail(screen) : undefined
      if (image)
        rememberLiveThumbnail(liveThumbnailKey(runtimeId, botId, 'desktop'), {
          image,
          takenAt: Date.now(),
        })
    }, 5000)
    return () => clearInterval(timer)
  }, [runtimeId, botId])
  return viewer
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
export function RemoteDesktopViewer({
  botId,
  taskId,
  isolation,
  enabledOverride,
  onControlChange,
  takeover = false,
  mini = false,
}: {
  botId?: string
  taskId?: string
  isolation?: 'isolated' | 'shared' | 'unavailable'
  enabledOverride?: boolean
  onControlChange?: (control: boolean) => void
  takeover?: boolean
  mini?: boolean
}) {
  const {
    request,
    agentWaitingForUnlock,
    lockedUseActive,
    connected,
    connection,
    botDesktopSupported,
    sessionDesktopsSupported,
    remoteDesktopEnabled,
    remoteDesktopStreamSupported,
    remoteDesktopMultiDisplaySupported,
    runtimeId,
  } = useSelectedWorkspace(selectRemoteDesktopWorkspace)
  const [hiDpi, setHiDpi] = useHiDpi()
  const thumbnail = useDesktopThumbnail(runtimeId, botId)
  if (!botId && !taskId && remoteDesktopEnabled === undefined) return null
  const isIsolatedSession = Boolean(taskId && isolation === 'isolated')
  const viewer = (
    <DesktopViewer
      botId={botId}
      taskId={taskId}
      isolation={isolation}
      onControlChange={onControlChange}
      hiDpi={!!botId && !mini && hiDpi}
      mini={mini}
      takeover={(!!botId || !!taskId) && takeover}
      request={request}
      agentWaitingForUnlock={agentWaitingForUnlock}
      lockedUseActive={lockedUseActive}
      connected={connected}
      enabled={
        enabledOverride ??
        (botId
          ? botDesktopSupported === true
          : taskId
            ? sessionDesktopsSupported === true
            : remoteDesktopEnabled === true)
      }
      multiDisplaySupported={
        !botId && !isIsolatedSession && remoteDesktopMultiDisplaySupported === true
      }
      unlockUrl={
        botId || isIsolatedSession
          ? undefined
          : async (id) => {
              if (!connection) throw new Error('Computer offline')
              const ticket = await request(
                '/api/remote-desktop/unlock-ticket',
                { id },
                responses.ticket,
              )
              return createRuntimeClient(connection).socketUrl('/ws/remote-desktop/unlock', ticket)
            }
      }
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
  if (!botId) return viewer
  return (
    <div ref={thumbnail} className={mini ? 'min-h-0 flex-1 overflow-auto p-2' : 'space-y-3'}>
      {!mini && <BotComputerToolbar botId={botId} hiDpi={hiDpi} onHiDpi={setHiDpi} />}
      {viewer}
    </div>
  )
}
