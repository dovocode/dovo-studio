import { useEffect, useState } from 'react'
import { KeyRound, Lock, LockKeyhole, Monitor } from 'lucide-react'
import {
  WorkspaceScope,
  useStudioHost,
  useToast,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { canSignLockedUse, signLockedUseApproval } from '@dovo/studio-core/locked-use-keys'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  cuaComputerUseStatusSchema,
  lockedUseChallengeSchema,
  mutableStruct,
  responses,
  runtimeComputerName,
  sameRuntimeConnection,
  type DesktopLockSummary,
  type LockedUseChallenge,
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
const createChallengeResponseSchema = mutableStruct({
  challenge: lockedUseChallengeSchema,
})

type LockedUseSource = {
  profile: RuntimeProfile
  runtimeId: string
  name: string
  candidate: boolean
  challenges: readonly LockedUseChallenge[]
  waitingForUnlock: boolean
  crossMachineUnlockSupported: boolean
  lockSummary?: DesktopLockSummary
}

const selectSources = (store: WorkspaceContextValue): LockedUseSource[] =>
  store.runtimes.flatMap((entry) => {
    const active =
      entry.profile.id === store.activeRuntimeId &&
      sameRuntimeConnection(entry.profile.connection, store.connection)
    const snapshot = active ? store.snapshot : entry.snapshot
    if (!(active ? store.connected : entry.connected) || !snapshot?.runtimeId) return []
    const challenges = (snapshot.lockedUseChallenges ?? []).filter(
      (challenge) => challenge.runtimeId === snapshot.runtimeId,
    )
    const waitingForUnlock = Boolean(
      snapshot.computerUseTasks?.some((task) => task.state === 'waiting_for_unlock') ||
      snapshot.remoteDesktopSession?.agentWaitingForUnlock,
    )
    const candidate = mayHoldLockedSession(snapshot)
    if (!candidate && challenges.length === 0 && !waitingForUnlock) return []
    return [
      {
        profile: entry.profile,
        runtimeId: snapshot.runtimeId,
        name: runtimeComputerName(entry),
        candidate,
        challenges,
        waitingForUnlock,
        crossMachineUnlockSupported: snapshot.crossMachineUnlockSupported === true,
        lockSummary: snapshot.desktopLockSummary,
      },
    ]
  })

const sameSources = (a: LockedUseSource[], b: LockedUseSource[]) =>
  a.length === b.length &&
  a.every(
    (entry, index) =>
      entry.profile === b[index]!.profile &&
      entry.runtimeId === b[index]!.runtimeId &&
      entry.name === b[index]!.name &&
      entry.candidate === b[index]!.candidate &&
      entry.waitingForUnlock === b[index]!.waitingForUnlock &&
      entry.crossMachineUnlockSupported === b[index]!.crossMachineUnlockSupported &&
      entry.lockSummary === b[index]!.lockSummary &&
      entry.challenges.length === b[index]!.challenges.length &&
      entry.challenges.every(
        (challenge, idx) => challenge.challengeId === b[index]!.challenges[idx]?.challengeId,
      ),
  )

const selectRequest = (store: WorkspaceContextValue) => ({ request: store.request })

/** Shows, on every page, pending cross-machine Mac unlocks and active locked-use sessions. */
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

function LockedUsePill({ source }: { source: LockedUseSource }) {
  const { name, profile, runtimeId, candidate, challenges, waitingForUnlock, lockSummary } = source
  const uiText = useInterfaceText()
  const { navigate } = useStudioHost()
  const toast = useToast()
  const { request } = useSelectedWorkspace(selectRequest)
  const [session, setSession] = useState<LockedSession | null>(null)
  const [busy, setBusy] = useState(false)
  const [relocking, setRelocking] = useState(false)
  const [error, setError] = useState('')
  const signing = canSignLockedUse()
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

  const approveChallenge = async (challenge: LockedUseChallenge) => {
    setBusy(true)
    setError('')
    try {
      const signed = await signLockedUseApproval(runtimeId, challenge)
      await request('/api/commands/cua/locked-use/approve', signed, responses.ok)
      toast.notify({ title: uiText('Approved unlock for {value0}', { value0: name }) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const denyChallenge = async (challenge: LockedUseChallenge) => {
    setBusy(true)
    setError('')
    try {
      await request(
        '/api/commands/cua/locked-use/deny',
        { challengeId: challenge.challengeId },
        responses.ok,
      )
      toast.notify({ title: uiText('Denied unlock request on {value0}', { value0: name }) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const unlockDeviceSigned = async () => {
    setBusy(true)
    setError('')
    try {
      const created = await request(
        '/api/commands/cua/locked-use/challenge',
        { purpose: 'Unlock waiting Mac task', scope: 'input' },
        createChallengeResponseSchema,
      )
      const signed = await signLockedUseApproval(runtimeId, created.challenge)
      await request('/api/commands/cua/locked-use/approve', signed, responses.ok)
      toast.notify({ title: uiText('Unlocked {value0}', { value0: name }) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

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

  const canOneClickSignedUnlock =
    source.crossMachineUnlockSupported &&
    signing &&
    lockSummary?.lockedUseEnabled === true &&
    lockSummary.lockedUseState === 'ready'

  const showPending = challenges.length > 0
  const showWaiting = !showPending && !session && waitingForUnlock
  const showActive = Boolean(session)

  if (!showPending && !showWaiting && !showActive && !error) return null

  return (
    <div className="mx-3 mt-2 flex flex-col items-center gap-1.5">
      {challenges.map((challenge) => (
        <aside
          key={challenge.challengeId}
          aria-label={uiText('Unlock approval needed')}
          className="flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-full border border-status-warning/60 bg-background py-1 pr-1.5 pl-3 text-xs shadow-sm"
        >
          <KeyRound size={12} className="shrink-0 text-status-warning" aria-hidden="true" />
          <span role="status" className="max-w-[42ch] truncate">
            {uiText('Unlock {value0} ({value1})', { value0: name, value1: challenge.scope })}
            {challenge.purpose ? ` · ${challenge.purpose}` : ''}
          </span>
          <Button
            size="sm"
            className="h-6 rounded-full"
            disabled={busy || !signing || Date.parse(challenge.expiresAt) <= Date.now()}
            onClick={() => void approveChallenge(challenge)}
          >
            {busy ? uiText('Unlocking…') : uiText('Approve & Unlock')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 rounded-full"
            disabled={busy}
            onClick={() => void denyChallenge(challenge)}
          >
            {uiText('Deny')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 rounded-full"
            disabled={busy}
            onClick={() => navigate({ viewId: 'remote-desktop', entityId: profile.id })}
          >
            <Monitor size={12} aria-hidden="true" />
            {uiText('Screen Sharing')}
          </Button>
        </aside>
      ))}

      {showWaiting && (
        <aside
          aria-label={uiText('Computer locked')}
          className="flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-full border border-status-warning/50 bg-background py-1 pr-1.5 pl-3 text-xs"
        >
          <Lock size={12} className="shrink-0 text-status-warning" aria-hidden="true" />
          <span role="status" className="truncate">
            {uiText('{value0} is locked · agent waiting', { value0: name })}
          </span>
          {canOneClickSignedUnlock && (
            <Button
              size="sm"
              className="h-6 rounded-full"
              disabled={busy}
              onClick={() => void unlockDeviceSigned()}
            >
              {busy ? uiText('Unlocking…') : uiText('Unlock (device-signed)')}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-6 rounded-full"
            disabled={busy}
            onClick={() => navigate({ viewId: 'remote-desktop', entityId: profile.id })}
          >
            <Monitor size={12} aria-hidden="true" />
            {uiText('Unlock with Screen Sharing')}
          </Button>
        </aside>
      )}

      {(showActive || error) && (
        <aside
          aria-label={uiText('Locked computer use')}
          className="flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-full border border-status-warning/50 bg-background py-1 pr-1 pl-3 text-xs"
        >
          {showActive && (
            <>
              <button
                type="button"
                className="flex min-w-0 items-center gap-2 rounded-full hover:underline"
                onClick={() => navigate({ viewId: 'computer-use', entityId: profile.id })}
              >
                <LockKeyhole
                  size={12}
                  className="shrink-0 text-status-warning"
                  aria-hidden="true"
                />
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
            </>
          )}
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
      )}
    </div>
  )
}
