import { useEffect, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import {
  WorkspaceScope,
  useStudioHost,
  useToast,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  cuaComputerUseStatusSchema,
  runtimeComputerName,
  sameRuntimeConnection,
  type RuntimeProfile,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import {
  lockedSession,
  lockedSessionLabel,
  mayHoldLockedSession,
  panicRelockMessage,
  panicRelockSchema,
  type LockedSession,
} from './locked-use'
import { useSelectedWorkspace } from './workspace-selector'

const pollMs = 5000

type LockedUseSource = { profile: RuntimeProfile; name: string; candidate: boolean }

const selectSources = (store: WorkspaceContextValue): LockedUseSource[] =>
  store.runtimes.flatMap((entry) => {
    const active =
      entry.profile.id === store.activeRuntimeId &&
      sameRuntimeConnection(entry.profile.connection, store.connection)
    const snapshot = active ? store.snapshot : entry.snapshot
    if (!(active ? store.connected : entry.connected) || !snapshot?.lockedUseSelfTestSupported)
      return []
    return [
      {
        profile: entry.profile,
        name: runtimeComputerName(entry),
        candidate: mayHoldLockedSession(snapshot),
      },
    ]
  })

const sameSources = (a: LockedUseSource[], b: LockedUseSource[]) =>
  a.length === b.length &&
  a.every(
    (entry, index) =>
      entry.profile === b[index]!.profile &&
      entry.name === b[index]!.name &&
      entry.candidate === b[index]!.candidate,
  )

const selectRequest = (store: WorkspaceContextValue) => ({ request: store.request })

/** Shows, on every page, which computer an agent operates while it is locked. */
export function LockedUseIndicator() {
  const sources = useSelectedWorkspace(selectSources, sameSources)
  return sources.map((source) => (
    <WorkspaceScope
      key={JSON.stringify([source.profile.id, source.profile.connection])}
      profile={source.profile}
    >
      <LockedUsePill source={source} />
    </WorkspaceScope>
  ))
}

function LockedUsePill({ source: { name, profile, candidate } }: { source: LockedUseSource }) {
  const uiText = useInterfaceText()
  const { navigate } = useStudioHost()
  const toast = useToast()
  const { request } = useSelectedWorkspace(selectRequest)
  const [session, setSession] = useState<LockedSession | null>(null)
  const [relocking, setRelocking] = useState(false)
  const [error, setError] = useState('')
  // A grant outlives its turn while the computer relocks, so keep reading until it is gone.
  const watching = candidate || !!session

  useEffect(() => {
    if (!watching) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        const status = await request(
          '/api/commands/cua/computer-use',
          {},
          cuaComputerUseStatusSchema,
        )
        if (!stopped) setSession(lockedSession(status))
      } catch {
        // Keep the last confirmed state. Hiding it would suggest that the computer is locked.
      }
      if (!stopped) timer = setTimeout(read, pollMs)
    }
    void read()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [request, watching])

  if (!session && !error) return null
  const relock = async () => {
    setRelocking(true)
    setError('')
    try {
      const result = await request('/api/locked-use/panic-relock', {}, panicRelockSchema)
      const message = uiText(panicRelockMessage(result), {
        value0: name,
        value1: result.cancelledRuns,
      })
      if (result.relocked) {
        setSession(null)
        toast.notify({ title: message })
      } else setError(message)
    } catch (cause) {
      setError(
        uiText('Relock is not confirmed on {value0}: {value1}', {
          value0: name,
          value1: cause instanceof Error ? cause.message : String(cause),
        }),
      )
    } finally {
      setRelocking(false)
    }
  }
  return (
    <aside
      aria-label={uiText('Locked computer use')}
      className="mx-3 mt-2 flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 self-center rounded-full border border-status-warning/50 bg-background py-1 pr-1 pl-3 text-xs"
    >
      <button
        type="button"
        className="flex min-w-0 items-center gap-2 rounded-full hover:underline"
        onClick={() => navigate({ viewId: 'computer-use', entityId: profile.id })}
      >
        <LockKeyhole size={12} className="shrink-0 text-status-warning" aria-hidden="true" />
        <span role="status" className="truncate">
          {session
            ? uiText(lockedSessionLabel(session), { value0: name })
            : uiText('Check {value0}', { value0: name })}
        </span>
      </button>
      <Button
        size="sm"
        variant="destructive"
        className="h-6 rounded-full"
        disabled={relocking}
        onClick={() => void relock()}
      >
        {relocking ? uiText('Relocking…') : uiText('Relock & revoke now')}
      </Button>
      {error && (
        <>
          <p role="alert" className="min-w-0 basis-full pr-2 text-destructive">
            {error}
          </p>
          {!session && (
            <Button size="sm" variant="ghost" className="h-6" onClick={() => setError('')}>
              {uiText('Dismiss')}
            </Button>
          )}
        </>
      )}
    </aside>
  )
}
