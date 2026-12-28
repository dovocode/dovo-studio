import { useState } from 'react'
import { WorkspaceScope, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  remoteDesktopResponseSchema,
  runtimeComputerName,
  sameRuntimeConnection,
  type RuntimeProfile,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

type SharingSource = { scope: string; profile: RuntimeProfile; name: string }

const selectSharingSources = (store: WorkspaceContextValue): SharingSource[] => {
  const result: SharingSource[] = []
  for (const entry of store.runtimes ?? []) {
    const isActive =
      entry.profile.id === store.activeRuntimeId &&
      sameRuntimeConnection(entry.profile.connection, store.connection)
    const connected = isActive ? store.connected : entry.connected
    const session = (isActive ? store.snapshot : entry.snapshot)?.remoteDesktopSession
    if (!connected || !session) continue
    result.push({
      scope: JSON.stringify([entry.profile.id, entry.profile.connection]),
      profile: entry.profile,
      name: runtimeComputerName(entry),
    })
  }
  return result
}

const sameSharingSources = (a: SharingSource[], b: SharingSource[]) =>
  a.length === b.length &&
  a.every(
    (entry, index) =>
      entry.scope === b[index]!.scope &&
      entry.profile === b[index]!.profile &&
      entry.name === b[index]!.name,
  )

const selectSharingStatus = (store: WorkspaceContextValue) => ({
  session: store.snapshot?.remoteDesktopSession,
  request: store.request,
})

export function RemoteDesktopSharing() {
  const sources = useSelectedWorkspace(selectSharingSources, sameSharingSources)
  if (!sources.length) return null
  return (
    <aside
      aria-label="Desktop sharing"
      className="fixed bottom-4 right-4 z-50 max-w-[calc(100vw-2rem)] space-y-2 rounded-lg border border-destructive/50 bg-background p-3 shadow-lg"
    >
      {sources.map((source) => (
        <WorkspaceScope key={source.scope} profile={source.profile}>
          <SharingStatus name={source.name} />
        </WorkspaceScope>
      ))}
    </aside>
  )
}
function SharingStatus({ name }: { name: string }) {
  const { session, request } = useSelectedWorkspace(selectSharingStatus)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!session) return null
  return (
    <div className="space-y-2">
      <p role="status" className="text-xs">
        {session.unlocking
          ? `${name}: ${session.viewer} is unlocking the desktop with macOS Screen Sharing`
          : session.locked
            ? `${name}: desktop locked · ${session.viewer} is waiting for unlock`
            : `${name}: ${session.botId ? 'Bot computer' : 'desktop'} ${session.control ? 'controlled' : 'viewed'} by ${session.viewer}`}
      </p>
      <Button
        size="sm"
        variant="destructive"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          setError('')
          void request(
            '/api/remote-desktop',
            { action: 'stop', id: session.id },
            remoteDesktopResponseSchema,
          )
            .catch((cause) =>
              setError(
                `Stop not confirmed: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
            )
            .finally(() => setBusy(false))
        }}
      >
        Stop sharing
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
