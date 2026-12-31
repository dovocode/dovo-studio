import { useCallback, useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import {
  responses,
  sessionDesktopResponseSchema,
  type ActiveSessionGrant,
  type Approval,
  type SessionDesktopCapabilities,
  type SessionDesktopInfo,
  type SessionDesktopIsolation,
  type SessionDesktopPauseReason,
} from '@dovo/protocol'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { RemoteDesktopViewer } from '@dovo/extension-runtime/remote-desktop-viewer'
import { Button, cn } from '@dovo/studio-ui'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Hand,
  Monitor,
  PauseCircle,
  Play,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react'

const EMPTY_DESKTOPS: readonly SessionDesktopInfo[] = []
const EMPTY_APPROVALS: readonly Approval[] = []
const EMPTY_GRANTS: readonly ActiveSessionGrant[] = []

function selectSessionDesktopState(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connected: store.connected,
    supported: store.snapshot?.sessionDesktopsSupported === true,
    capabilities: store.snapshot?.sessionDesktopCapabilities,
    desktops: store.snapshot?.sessionDesktops ?? EMPTY_DESKTOPS,
    approvals: store.snapshot?.approvals ?? EMPTY_APPROVALS,
    activeSessionGrants: store.snapshot?.activeSessionGrants ?? EMPTY_GRANTS,
    actionApprovalsSupported: store.snapshot?.actionApprovalsSupported === true,
  }
}

function isolationBadge(isolation: SessionDesktopIsolation): {
  label: string
  className: string
} {
  if (isolation === 'isolated') {
    return {
      label: 'Isolated',
      className: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    }
  }
  if (isolation === 'shared') {
    return {
      label: 'Shared input',
      className: 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300',
    }
  }
  return {
    label: 'Unavailable',
    className: 'border-destructive/35 bg-destructive/10 text-destructive',
  }
}

function backendLabel(
  backend: SessionDesktopCapabilities['backend'] | SessionDesktopInfo['backend'],
): string {
  switch (backend) {
    case 'linux-xvfb':
      return 'Linux private Xvfb'
    case 'macos-virtual-display':
      return 'macOS virtual display (shared HID)'
    case 'macos-spaces':
      return 'macOS Spaces (shared HID)'
    case 'shared-host':
      return 'Shared host desktop'
    case 'none':
      return 'None'
  }
}

function pauseReasonMessage(reason: SessionDesktopPauseReason | null | undefined): string {
  switch (reason) {
    case 'human-takeover':
      return 'Paused while you control this session desktop.'
    case 'user-activity':
      return 'Paused because local mouse or keyboard activity was detected on this Mac.'
    case 'focus-loss':
      return 'Paused because focus moved away from this session’s owned windows.'
    case 'space-changed':
      return 'Paused because the active macOS Space changed. Dovo never switches your Space automatically.'
    case 'target-mismatch':
      return 'Paused because the frontmost window did not match the intended target.'
    case 'permission-missing':
      return 'Paused because required OS permissions (Accessibility or Screen Recording) are missing.'
    case 'manual':
      return 'Paused manually.'
    default:
      return 'Paused.'
  }
}

function formatExpiry(expiresAt: string | null | undefined): string | null {
  if (!expiresAt) return null
  const diffMs = Date.parse(expiresAt) - Date.now()
  if (Number.isNaN(diffMs)) return null
  if (diffMs <= 0) return 'expiring soon'
  const minutes = Math.ceil(diffMs / 60_000)
  return `${minutes}m left`
}

export function SessionDesktopPane({ taskId, onClose }: { taskId: string; onClose?: () => void }) {
  const {
    request,
    connected,
    supported,
    capabilities,
    desktops,
    approvals,
    activeSessionGrants,
    actionApprovalsSupported,
  } = useWorkspaceSelector(selectSessionDesktopState, sameWorkspaceFields)

  const snapshotDesktop = useMemo(
    () => desktops.find((entry) => entry.taskId === taskId) ?? null,
    [desktops, taskId],
  )
  const [liveDesktop, setLiveDesktop] = useState<SessionDesktopInfo | null>(null)
  const [liveCapabilities, setLiveCapabilities] = useState<SessionDesktopCapabilities | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [watchOpen, setWatchOpen] = useState(false)
  const [takeoverViewer, setTakeoverViewer] = useState(false)

  const desktop = snapshotDesktop ?? liveDesktop
  const effectiveCapabilities = capabilities ?? liveCapabilities
  const isolation: SessionDesktopIsolation =
    desktop?.isolation ?? effectiveCapabilities?.isolation ?? 'unavailable'
  const badge = isolationBadge(isolation)

  const threadApprovals = useMemo(
    () => approvals.filter((approval) => approval.taskId === taskId),
    [approvals, taskId],
  )
  const desktopGrants = useMemo(
    () =>
      activeSessionGrants.filter(
        (grant) =>
          grant.taskId === taskId &&
          (grant.toolPattern === 'desktop_cua' || grant.toolPattern === '*'),
      ),
    [activeSessionGrants, taskId],
  )

  const runAction = useCallback(
    async (
      action:
        | 'status'
        | 'allocate'
        | 'release'
        | 'takeover'
        | 'handback'
        | 'pause'
        | 'resume'
        | 'extend',
      extra?: Record<string, unknown>,
    ) => {
      if (!connected || !supported) return
      setBusy(action)
      setError('')
      try {
        const res = await request(
          '/api/session-desktops/action',
          { taskId, action, ...extra },
          sessionDesktopResponseSchema,
        )
        setLiveCapabilities(res.capabilities)
        setLiveDesktop(res.desktop)
        return res
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        return undefined
      } finally {
        setBusy(null)
      }
    },
    [connected, supported, request, taskId],
  )

  useEffect(() => {
    setLiveDesktop(null)
    setError('')
    setWatchOpen(false)
    setTakeoverViewer(false)
    if (connected && supported) {
      void runAction('status')
    }
  }, [taskId, connected, supported, runAction])

  const handleTakeover = async () => {
    const res = await runAction('takeover')
    if (res) {
      setWatchOpen(true)
      setTakeoverViewer(true)
    }
  }

  const handleHandback = async () => {
    setTakeoverViewer(false)
    await runAction('handback')
  }

  const handleViewerControlChange = useCallback(
    (controlEnabled: boolean) => {
      if (!desktop || desktop.state === 'unallocated' || desktop.state === 'unavailable') return
      if (controlEnabled && desktop.controlOwner !== 'human') {
        void runAction('takeover')
      } else if (!controlEnabled && desktop.controlOwner === 'human') {
        setTakeoverViewer(false)
        void runAction('handback')
      }
    },
    [desktop, runAction],
  )

  const handleApproval = async (
    id: string,
    decision: 'approve' | 'approve-for-session' | 'deny',
  ) => {
    setBusy(`approval:${id}`)
    setError('')
    try {
      await request('/api/approvals', { id, allow: decision !== 'deny', decision }, responses.ok)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  const handleGrantDesktopCua = async () => {
    setBusy('grant-cua')
    setError('')
    try {
      await request(
        '/api/approvals/session-grants/grant',
        {
          taskId,
          toolPattern: 'desktop_cua',
          actionKind: 'ordinary',
          label: 'Allow ordinary desktop_cua actions in this thread desktop',
        },
        Schema.Unknown,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  const handleRevokeGrant = async (grantId: string) => {
    setBusy(`revoke:${grantId}`)
    setError('')
    try {
      await request('/api/approvals/session-grants/revoke', { grantId }, responses.ok)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  if (!supported) {
    return (
      <div className="flex h-full flex-col overflow-auto p-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Monitor className="h-4 w-4 text-muted-foreground" />
            <span>Session desktop</span>
          </div>
          {onClose && (
            <Button variant="ghost" size="icon" aria-label="Close desktop pane" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        <div className="mt-4 space-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
          <p className="font-medium">Per-session virtual desktops require a newer runtime.</p>
          <p className="text-xs text-muted-foreground">
            This connected computer does not advertise session desktop support yet. Update the
            runtime on this host, or use the Browser tab for isolated web automation.
          </p>
        </div>
      </div>
    )
  }

  const isAllocated =
    desktop !== null && desktop.state !== 'unallocated' && desktop.state !== 'unavailable'
  const isHumanControl = desktop?.controlOwner === 'human'
  const isPaused = desktop?.state === 'paused' || Boolean(desktop?.pauseReason)
  const canStream = Boolean(effectiveCapabilities?.available && isolation !== 'unavailable')
  const expiryText = formatExpiry(desktop?.expiresAt)

  return (
    <div className="flex h-full flex-col overflow-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Monitor className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-sm font-medium">Session desktop</h2>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 text-micro font-medium',
              badge.className,
            )}
          >
            {badge.label}
          </span>
          {effectiveCapabilities && (
            <span className="text-xs text-muted-foreground">
              {backendLabel(desktop?.backend ?? effectiveCapabilities.backend)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={!connected || busy !== null}
            onClick={() => void runAction('status')}
          >
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            Refresh
          </Button>
          {onClose && (
            <Button variant="ghost" size="icon" aria-label="Close desktop pane" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-3">
        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        {desktop?.recoveredFromCrash && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Recovered after an unexpected display exit. Session identity and browser profile were
              preserved.
            </span>
          </div>
        )}

        {isolation === 'unavailable' && (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs">
            <p className="font-medium text-foreground">
              Virtual desktop is unavailable on this host.
            </p>
            {(desktop?.detail ?? effectiveCapabilities?.detail) && (
              <p className="text-muted-foreground">
                {desktop?.detail ?? effectiveCapabilities?.detail}
              </p>
            )}
            {(desktop?.fallback ?? effectiveCapabilities?.fallback) && (
              <p className="text-foreground">
                Fallback: {desktop?.fallback ?? effectiveCapabilities?.fallback}
              </p>
            )}
            {effectiveCapabilities?.linux &&
              effectiveCapabilities.linux.missingTools.length > 0 && (
                <p className="text-muted-foreground">
                  Missing Linux tools: {effectiveCapabilities.linux.missingTools.join(', ')}
                </p>
              )}
          </div>
        )}

        {isolation === 'shared' && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div>
              <p className="font-medium">Shared macOS input model</p>
              <p className="mt-0.5 opacity-90">
                macOS Spaces and virtual displays share one HID keyboard and pointer queue. Dovo
                serializes agent input, verifies session-owned window focus, and pauses
                automatically on local user activity, focus loss, or Space changes.
              </p>
            </div>
          </div>
        )}

        {isPaused && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
          >
            <div className="flex items-start gap-2">
              <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-medium">Agent desktop input is paused</p>
                <p className="text-muted-foreground">{pauseReasonMessage(desktop?.pauseReason)}</p>
              </div>
            </div>
            {!isHumanControl && (
              <Button
                size="sm"
                variant="outline"
                disabled={!connected || busy !== null}
                onClick={() => void runAction('resume')}
              >
                <Play className="mr-1 h-3.5 w-3.5" />
                Resume agent
              </Button>
            )}
          </div>
        )}

        <div className="rounded-lg border bg-card p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {isAllocated ? 'Allocated' : 'Not allocated (lazy)'}
                </span>
                {desktop?.display && (
                  <code className="rounded bg-muted px-1.5 py-0.5 text-micro">
                    DISPLAY={desktop.display}
                  </code>
                )}
                {desktop?.resolution && (
                  <span className="text-muted-foreground">{desktop.resolution}</span>
                )}
                {expiryText && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    {expiryText}
                  </span>
                )}
              </div>
              {desktop && (
                <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                  <span>Control: {desktop.controlOwner}</span>
                  <span>Browser profile: {desktop.browserProfileId}</span>
                  {(desktop.ownedWindows?.length ?? 0) > 0 && (
                    <span>Owned windows: {desktop.ownedWindows?.length}</span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!isAllocated ? (
                <Button
                  size="sm"
                  disabled={!connected || busy !== null || !canStream}
                  onClick={() => void runAction('allocate')}
                >
                  Start session desktop
                </Button>
              ) : (
                <>
                  {!watchOpen && canStream && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!connected || busy !== null}
                      onClick={() => {
                        setTakeoverViewer(false)
                        setWatchOpen(true)
                      }}
                    >
                      <Monitor className="mr-1 h-3.5 w-3.5" />
                      Watch
                    </Button>
                  )}
                  {isHumanControl ? (
                    <Button
                      size="sm"
                      variant="default"
                      disabled={!connected || busy !== null}
                      onClick={() => void handleHandback()}
                    >
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                      Hand back to agent
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!connected || busy !== null || !canStream}
                      onClick={() => void handleTakeover()}
                    >
                      <Hand className="mr-1 h-3.5 w-3.5" />
                      Take over
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!connected || busy !== null}
                    onClick={() => void runAction('extend', { extraMinutes: 15 })}
                  >
                    +15m
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!connected || busy !== null}
                    onClick={() => {
                      setWatchOpen(false)
                      setTakeoverViewer(false)
                      void runAction('release')
                    }}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" />
                    Release
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {(threadApprovals.length > 0 || actionApprovalsSupported) && (
          <div className="space-y-2 rounded-lg border bg-card p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium">
                <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Desktop approvals and session grants</span>
              </div>
              {actionApprovalsSupported && (
                <div className="flex items-center gap-1.5">
                  {desktopGrants.length > 0 ? (
                    desktopGrants.map((grant) => (
                      <Button
                        key={grant.id}
                        size="sm"
                        variant="outline"
                        disabled={!connected || busy !== null}
                        onClick={() => void handleRevokeGrant(grant.id)}
                      >
                        <ShieldOff className="mr-1 h-3.5 w-3.5" />
                        Revoke desktop grant
                      </Button>
                    ))
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!connected || busy !== null}
                      onClick={() => void handleGrantDesktopCua()}
                    >
                      <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                      Allow desktop_cua for session
                    </Button>
                  )}
                </div>
              )}
            </div>
            <p className="text-muted-foreground">
              {desktopGrants.length > 0
                ? 'Ordinary desktop_cua actions are approved for this thread. Sensitive actions (payments, credentials, deletions, external sends) still require explicit approval.'
                : 'Agent desktop actions use Dovo’s existing thread approvals. You can grant ordinary desktop_cua actions for this session or approve each request below.'}
            </p>
            {threadApprovals.length > 0 && (
              <div className="space-y-2 pt-1">
                {threadApprovals.map((approval) => (
                  <div
                    key={approval.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{approval.title}</p>
                      {approval.detail && (
                        <p className="truncate text-muted-foreground">{approval.detail}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="default"
                        disabled={!connected || busy !== null}
                        onClick={() => void handleApproval(approval.id, 'approve')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!connected || busy !== null}
                        onClick={() => void handleApproval(approval.id, 'approve-for-session')}
                      >
                        Allow for session
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={!connected || busy !== null}
                        onClick={() => void handleApproval(approval.id, 'deny')}
                      >
                        Deny
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {watchOpen && canStream && (
          <div className="rounded-lg border bg-card p-3">
            <RemoteDesktopViewer
              taskId={taskId}
              isolation={isolation}
              enabledOverride={canStream}
              takeover={takeoverViewer}
              onControlChange={handleViewerControlChange}
            />
          </div>
        )}
      </div>
    </div>
  )
}
