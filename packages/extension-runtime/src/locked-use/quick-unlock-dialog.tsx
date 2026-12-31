import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { KeyRound, Lock, LockOpen, Monitor, RefreshCw, ShieldCheck } from 'lucide-react'
import type { Schema } from 'effect'
import {
  createRuntimeClient,
  cuaComputerUseStatusSchema,
  lockedUseChallengeSchema,
  mutableStruct,
  randomUUID,
  remoteDesktopResponseSchema,
  responses,
  sameRuntimeConnection,
  type CuaComputerUseStatus,
  type LockedUseChallenge,
  type RuntimeProfile,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import {
  canSignLockedUse,
  enrollLockedUseKey,
  hasLockedUseKey,
  lockedUseKeyStorageMode,
  signLockedUseApproval,
} from '@dovo/studio-core/locked-use-keys'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@dovo/studio-ui'
import { getDesktopUnlockLoader, type DesktopUnlockProps } from './desktop-unlock-registry'
import { useSelectedWorkspace } from '../workspace-selector'

const createChallengeResponseSchema = mutableStruct({
  challenge: lockedUseChallengeSchema,
})

function selectQuickUnlockWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connected: store.connected,
    connection: store.connection,
    snapshot: store.snapshot,
    runtimes: store.runtimes,
    activeRuntimeId: store.activeRuntimeId,
  }
}

export function QuickUnlockDialog({
  open,
  onOpenChange,
  profile,
  computerName,
  initialMode = 'overview',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  profile?: RuntimeProfile
  computerName: string
  initialMode?: 'overview' | 'screen-sharing'
}) {
  if (!open) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden">
        <QuickUnlockContent
          profile={profile}
          computerName={computerName}
          initialMode={initialMode}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function QuickUnlockContent({
  profile,
  computerName,
  initialMode,
  onClose,
}: {
  profile?: RuntimeProfile
  computerName: string
  initialMode: 'overview' | 'screen-sharing'
  onClose: () => void
}) {
  const {
    request: activeRequest,
    connected: activeConnected,
    connection: activeConnection,
    snapshot: activeSnapshot,
    runtimes,
    activeRuntimeId,
  } = useSelectedWorkspace(selectQuickUnlockWorkspace)

  const isTargetActive =
    !profile ||
    (profile.id === activeRuntimeId &&
      Boolean(activeConnection) &&
      sameRuntimeConnection(profile.connection, activeConnection))
  const matchedEntry = profile
    ? runtimes?.find(
        (entry) =>
          entry.profile.id === profile.id &&
          sameRuntimeConnection(entry.profile.connection, profile.connection),
      )
    : undefined
  const connection = profile ? profile.connection : activeConnection
  const snapshot = isTargetActive ? activeSnapshot : matchedEntry?.snapshot
  const connected = isTargetActive ? activeConnected : (matchedEntry?.connected ?? true)
  const runtimeId = snapshot?.runtimeId ?? profile?.connection.runtimeId

  const request = useCallback(
    <T extends Schema.Codec<unknown, unknown>>(path: string, input: unknown, schema: T) => {
      if (isTargetActive || !profile) {
        return activeRequest(path, input, schema)
      }
      return createRuntimeClient(profile.connection).request(path, input, schema)
    },
    [activeRequest, isTargetActive, profile],
  )

  const [status, setStatus] = useState<CuaComputerUseStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [screenSessionId, setScreenSessionId] = useState<string | null>(null)
  const [screenUsername, setScreenUsername] = useState<string | undefined>(undefined)
  const [UnlockView, setUnlockView] = useState<ComponentType<DesktopUnlockProps> | null>(null)
  const [unlockViewError, setUnlockViewError] = useState('')
  const sessionRef = useRef<string | null>(null)
  const autoStartedScreen = useRef(false)
  const signingAvailable = canSignLockedUse()
  const storageMode = lockedUseKeyStorageMode()

  const refresh = useCallback(async () => {
    if (!connected) return
    setLoading(true)
    try {
      const next = await request('/api/commands/cua/computer-use', {}, cuaComputerUseStatusSchema)
      setStatus(next)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [connected, request])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!runtimeId) {
      setHasKey(null)
      return
    }
    let cancelled = false
    void hasLockedUseKey(runtimeId)
      .then((value) => {
        if (!cancelled) setHasKey(value)
      })
      .catch(() => {
        if (!cancelled) setHasKey(false)
      })
    return () => {
      cancelled = true
    }
  }, [runtimeId, status?.lockedUse.enrolledDevices.length])

  const stopScreenSession = useCallback(async () => {
    const activeId = sessionRef.current
    sessionRef.current = null
    setScreenSessionId(null)
    if (!activeId) return
    await request(
      '/api/remote-desktop',
      { action: 'stop', id: activeId },
      remoteDesktopResponseSchema,
    ).catch(() => {})
  }, [request])

  useEffect(() => {
    return () => {
      void stopScreenSession()
    }
  }, [stopScreenSession])

  useEffect(() => {
    if (!screenSessionId) return
    const loader = getDesktopUnlockLoader()
    if (!loader) {
      setUnlockViewError(
        'Embedded Screen Sharing is unavailable in this view. Open Remote desktop settings for this computer to unlock it.',
      )
      return
    }
    let cancelled = false
    setUnlockViewError('')
    void loader()
      .then((Component) => {
        if (!cancelled) setUnlockView(() => Component)
      })
      .catch((cause) => {
        if (!cancelled) {
          setUnlockViewError(cause instanceof Error ? cause.message : String(cause))
        }
      })
    return () => {
      cancelled = true
    }
  }, [screenSessionId])

  const startScreenSharingUnlock = useCallback(async () => {
    if (!connected) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const id = randomUUID()
      const started = await request(
        '/api/remote-desktop',
        { action: 'start', id },
        remoteDesktopResponseSchema,
      )
      const sessionId = started.session?.id ?? id
      sessionRef.current = sessionId
      setScreenSessionId(sessionId)
      setScreenUsername(started.session?.unlockUsername)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [connected, request])

  useEffect(() => {
    if (
      initialMode === 'screen-sharing' &&
      !autoStartedScreen.current &&
      status?.recovery.remoteDesktopEnabled &&
      status.recovery.remoteUnlockSupported &&
      !screenSessionId
    ) {
      autoStartedScreen.current = true
      void startScreenSharingUnlock()
    }
  }, [initialMode, screenSessionId, startScreenSharingUnlock, status])

  // Poll while screen sharing unlock is open so we show when the Mac unlocks.
  useEffect(() => {
    if (!screenSessionId || !connected) return
    let stopped = false
    const timer = setInterval(() => {
      void request('/api/commands/cua/computer-use', {}, cuaComputerUseStatusSchema)
        .then((next) => {
          if (stopped) return
          setStatus(next)
          if (next.readiness.state === 'ready') {
            setNotice(`${computerName} is now unlocked.`)
            void stopScreenSession()
          }
        })
        .catch(() => {})
    }, 2500)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [computerName, connected, request, screenSessionId, stopScreenSession])

  const pendingChallenges = (snapshot?.lockedUseChallenges ?? []).filter(
    (entry) => !runtimeId || entry.runtimeId === runtimeId,
  )

  const approveChallenge = async (challenge: LockedUseChallenge) => {
    if (!runtimeId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const signed = await signLockedUseApproval(runtimeId, challenge)
      await request('/api/commands/cua/locked-use/approve', signed, responses.ok)
      setNotice(`Approved device-signed unlock for ${computerName}.`)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const denyChallenge = async (challenge: LockedUseChallenge) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request(
        '/api/commands/cua/locked-use/deny',
        { challengeId: challenge.challengeId },
        responses.ok,
      )
      setNotice('Unlock request denied.')
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const requestAndApproveManualUnlock = async () => {
    if (!runtimeId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const created = await request(
        '/api/commands/cua/locked-use/challenge',
        { purpose: 'Cross-machine remote unlock', scope: 'input' },
        createChallengeResponseSchema,
      )
      const signed = await signLockedUseApproval(runtimeId, created.challenge)
      await request('/api/commands/cua/locked-use/approve', signed, responses.ok)
      setNotice(`${computerName} unlocked with a device-signed grant.`)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const enrollThisDevice = async () => {
    if (!runtimeId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const key = await enrollLockedUseKey(runtimeId)
      await request('/api/commands/cua/locked-use/enroll', key, responses.ok)
      setHasKey(true)
      setNotice(
        `Enrolled this device in ${storageMode === 'keychain' ? 'system keychain' : 'local storage'}.`,
      )
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const revokeGrant = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request(
        '/api/commands/cua/locked-use/revoke',
        { reason: 'Revoked from cross-machine unlock dialog.' },
        responses.ok,
      )
      setNotice(`Relocked ${computerName} and revoked the active grant.`)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const readinessState = status?.readiness.state ?? snapshot?.desktopLockSummary?.state ?? 'unknown'
  const lockedUse = status?.lockedUse
  const grant = lockedUse?.grant
  const isGrantActive =
    grant?.state === 'active' || grant?.state === 'preparing' || grant?.state === 'relocking'
  const canManualSignedUnlock =
    snapshot?.crossMachineUnlockSupported === true &&
    readinessState === 'locked' &&
    lockedUse?.enabled === true &&
    lockedUse.state === 'ready' &&
    signingAvailable &&
    hasKey === true
  const canEnrollNow =
    readinessState === 'ready' &&
    lockedUse?.enabled === true &&
    (lockedUse.state === 'not_enrolled' || lockedUse.state === 'ready') &&
    signingAvailable

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      <DialogHeader className="shrink-0">
        <DialogTitle className="flex items-center gap-2">
          {readinessState === 'locked' ? (
            <Lock className="size-4 text-status-warning" aria-hidden="true" />
          ) : (
            <LockOpen className="size-4 text-status-success" aria-hidden="true" />
          )}
          <span>Unlock {computerName}</span>
        </DialogTitle>
        <DialogDescription>
          Unlock this Mac from another paired device with a signed approval or macOS Screen Sharing.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              Desktop:{' '}
              {readinessState === 'locked'
                ? 'Locked'
                : readinessState === 'ready'
                  ? 'Unlocked'
                  : readinessState === 'no_graphical_session'
                    ? 'No graphical session'
                    : 'Checking…'}
            </span>
            {lockedUse && (
              <span className="text-muted-foreground">
                · Device-signed:{' '}
                {lockedUse.enabled ? lockedUse.state.replace(/_/g, ' ') : 'disabled'}
              </span>
            )}
            {isGrantActive && grant && (
              <span className="text-status-warning">· Grant {grant.state}</span>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!connected || loading}
            onClick={() => void refresh()}
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs"
          >
            {notice}
          </p>
        )}

        {pendingChallenges.length > 0 && (
          <section className="space-y-2 rounded-md border border-status-warning/50 bg-status-warning/5 p-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold">
              <ShieldCheck className="size-3.5 text-status-warning" aria-hidden="true" />
              Pending device-signed approvals
            </h3>
            {pendingChallenges.map((challenge) => (
              <div
                key={challenge.challengeId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {challenge.purpose || `Unlock for ${challenge.scope}`}
                  </p>
                  <p className="text-muted-foreground">
                    Scope: {challenge.scope} · Task: {challenge.taskId} · Expires{' '}
                    {new Date(challenge.expiresAt).toLocaleTimeString()}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !connected || !signingAvailable}
                    onClick={() => void approveChallenge(challenge)}
                  >
                    Approve &amp; Unlock
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy || !connected}
                    onClick={() => void denyChallenge(challenge)}
                  >
                    Deny
                  </Button>
                </div>
              </div>
            ))}
          </section>
        )}

        <section className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                <KeyRound className="size-3.5" aria-hidden="true" />
                Device-signed unlock
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Signs a single-use Ed25519 challenge stored in{' '}
                {storageMode === 'keychain' ? 'your OS keychain' : 'this client'} (works over HTTP
                LAN/VPN without typing your Mac password).
              </p>
            </div>
            {isGrantActive && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy || !connected}
                onClick={() => void revokeGrant()}
              >
                Relock &amp; revoke now
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {canManualSignedUnlock && (
              <Button
                type="button"
                size="sm"
                disabled={busy || !connected}
                onClick={() => void requestAndApproveManualUnlock()}
              >
                Unlock {computerName} (device-signed)
              </Button>
            )}
            {canEnrollNow && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !connected}
                onClick={() => void enrollThisDevice()}
              >
                {hasKey ? 'Re-enroll this device' : 'Enroll this device'}
              </Button>
            )}
            {readinessState === 'locked' && !canManualSignedUnlock && (
              <p className="text-xs text-muted-foreground">
                {!lockedUse?.enabled
                  ? 'Enable Locked computer access in Computer use settings on this Mac to use device-signed unlock.'
                  : lockedUse.state !== 'ready'
                    ? (lockedUse.error ?? 'Finish locked-use plug-in setup on this Mac first.')
                    : hasKey === false
                      ? 'This device is not enrolled yet. Enroll it once while the Mac is unlocked, or use Screen Sharing below.'
                      : 'Update this Mac’s Dovo runtime to request on-demand challenges.'}
              </p>
            )}
          </div>
        </section>

        <section className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold">
                <Monitor className="size-3.5" aria-hidden="true" />
                Interactive macOS Screen Sharing unlock
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Opens the Mac’s native login screen inside Studio so you can unlock the full desktop
                session directly.
              </p>
            </div>
            {!screenSessionId && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  busy ||
                  !connected ||
                  !status?.recovery.remoteDesktopEnabled ||
                  !status.recovery.remoteUnlockSupported
                }
                onClick={() => void startScreenSharingUnlock()}
              >
                Open Screen Sharing lock screen
              </Button>
            )}
          </div>
          {status && !status.recovery.remoteDesktopEnabled && (
            <p className="text-xs text-muted-foreground">
              Turn on Remote desktop on {computerName} to unlock via Screen Sharing.
            </p>
          )}
          {status?.recovery.remoteDesktopEnabled && !status.recovery.remoteUnlockSupported && (
            <p className="text-xs text-muted-foreground">
              Enable Screen Sharing in macOS System Settings on {computerName} to unlock remotely.
            </p>
          )}
          {screenSessionId && unlockViewError && (
            <p role="alert" className="text-xs text-destructive">
              {unlockViewError}
            </p>
          )}
          {screenSessionId && !UnlockView && !unlockViewError && (
            <p role="status" className="text-xs text-muted-foreground">
              Loading Screen Sharing unlock viewer…
            </p>
          )}
          {screenSessionId && connection && UnlockView && (
            <UnlockView
              id={screenSessionId}
              username={screenUsername}
              onClose={() => void stopScreenSession()}
              unlockUrl={async (id) => {
                const ticket = await request(
                  '/api/remote-desktop/unlock-ticket',
                  { id },
                  responses.ticket,
                )
                return createRuntimeClient(connection).socketUrl(
                  '/ws/remote-desktop/unlock',
                  ticket,
                )
              }}
            />
          )}
        </section>
      </div>

      <div className="flex shrink-0 justify-end">
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  )
}
