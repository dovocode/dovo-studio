import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Disclosure } from '@dovo/studio-ui'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  createRuntimeUpgradeManager,
  runtimeUpgradeTargets,
  runtimeUpgradeIdentity,
  runtimeUpdate,
  runtimeUpgradeBlocked,
  type RuntimeUpgradeEntry,
} from '@dovo/protocol'
import {
  Badge,
  Button,
  Checkbox,
  ChoicePicker,
  MessageResponse,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Check, Copy } from 'lucide-react'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { evaluateCanaryHealthGate } from './runtime-refinements'

export type ReleaseNotesPreview = {
  version: string
  url: string
  notes: string
  computerNames: string[]
}

export function collectReleaseNotesPreviews(
  targets: readonly RuntimeUpgradeEntry[],
  releases: Parameters<typeof runtimeUpdate>[1],
): ReleaseNotesPreview[] {
  const byVersion = new Map<string, ReleaseNotesPreview>()
  for (const entry of targets) {
    const update = runtimeUpdate(entry.snapshot, releases)
    if (!update.available || !update.latest) continue
    const key = update.latest.version
    const existing = byVersion.get(key)
    if (existing) {
      existing.computerNames.push(entry.profile.name)
    } else {
      byVersion.set(key, {
        version: update.latest.version,
        url: update.latest.url,
        notes: update.latest.notes || 'Release notes are unavailable.',
        computerNames: [entry.profile.name],
      })
    }
  }
  return [...byVersion.values()]
}

export function selectCanaryRolloutPlan(
  eligibleIds: readonly string[],
  preferredCanaryId?: string,
): { canaryId: string; remainingIds: string[] } | null {
  if (!eligibleIds.length) return null
  const canaryId =
    preferredCanaryId && eligibleIds.includes(preferredCanaryId)
      ? preferredCanaryId
      : eligibleIds[0]!
  return {
    canaryId,
    remainingIds: eligibleIds.filter((id) => id !== canaryId),
  }
}

function hasRunningWork(snapshot: WorkspaceContextValue['runtimes'][number]['snapshot']): boolean {
  if (!snapshot) return false
  return (
    snapshot.workspace.tasks.some((task) => !task.replica && task.status === 'running') ||
    snapshot.runs.some((run) => run.status === 'running')
  )
}

function selectUpgradeWorkspace(store: WorkspaceContextValue) {
  return { runtimes: store.runtimes, refreshRuntime: store.refreshRuntime }
}

function sameUpgradeWorkspace(
  left: ReturnType<typeof selectUpgradeWorkspace>,
  right: ReturnType<typeof selectUpgradeWorkspace>,
): boolean {
  if (left.refreshRuntime !== right.refreshRuntime) return false
  if (left.runtimes === right.runtimes) return true
  if (left.runtimes.length !== right.runtimes.length) return false
  for (let i = 0; i < left.runtimes.length; i++) {
    const a = left.runtimes[i]!
    const b = right.runtimes[i]!
    if (a.profile !== b.profile || a.connected !== b.connected) return false
    const as = a.snapshot
    const bs = b.snapshot
    if (as === bs) continue
    if (!as || !bs) return false
    if (
      as.runtimeId !== bs.runtimeId ||
      as.runtimeHost !== bs.runtimeHost ||
      as.releaseVersion !== bs.releaseVersion ||
      as.releaseDistribution !== bs.releaseDistribution ||
      as.releaseCanUpdate !== bs.releaseCanUpdate ||
      as.desktopApp !== bs.desktopApp ||
      hasRunningWork(as) !== hasRunningWork(bs)
    )
      return false
  }
  return true
}

export function ComputerUpdates() {
  const uiText = useInterfaceText()

  const { runtimes, refreshRuntime } = useSelectedWorkspace(
    selectUpgradeWorkspace,
    sameUpgradeWorkspace,
  )
  const targets = runtimeUpgradeTargets(runtimes)
  const current = useRef({ runtimes: targets, refreshRuntime })
  current.current = { runtimes: targets, refreshRuntime }
  const [manager] = useState(() =>
    createRuntimeUpgradeManager({
      entries: () => current.current.runtimes,
      refreshed: (entry) => current.current.refreshRuntime(entry.sourceProfile ?? entry.profile),
    }),
  )
  const state = useSyncExternalStore(manager.subscribe, manager.getSnapshot)
  const bindings = JSON.stringify(
    targets.map((entry) => [entry.profile.id, runtimeUpgradeIdentity(entry)]),
  )
  useLayoutEffect(() => manager.sync(), [manager, bindings])
  const [open, setOpen] = useState(false)
  const updating =
    state.busy.length > 0 ||
    Object.values(state.statuses).some((status) =>
      ['queued', 'downloading', 'installing', 'downloaded'].includes(status.status),
    )
  useEffect(() => {
    if (open) void manager.check()
  }, [manager, open])
  useEffect(() => {
    // Keep tracking an initiated update when the dialog closes, including automatic restarts.
    if (!open && !updating) return
    const timer = setInterval(() => void manager.poll(), 3000)
    return () => {
      clearInterval(timer)
    }
  }, [manager, open, updating])
  const [confirmAll, setConfirmAll] = useState(false)
  const [resumeInterrupted, setResumeInterrupted] = useState(false)
  const [canaryId, setCanaryId] = useState('')
  const [copiedNotesVersion, setCopiedNotesVersion] = useState('')
  const [canaryRollout, setCanaryRollout] = useState<{
    canaryId: string
    expectedVersion?: string
    remainingIds: string[]
    restartDesktops: boolean
    resumeInterrupted: boolean
  } | null>(null)
  const eligible = (entry: RuntimeUpgradeEntry) => {
    const status = state.statuses[entry.profile.id]?.status
    return (
      !runtimeUpgradeBlocked(entry) &&
      runtimeUpdate(entry.snapshot, state.releases).available &&
      !['queued', 'downloading', 'installing', 'downloaded'].includes(status ?? '')
    )
  }
  const all = targets
    .filter(
      (entry) =>
        !runtimeUpgradeBlocked(entry, true) &&
        runtimeUpdate(entry.snapshot, state.releases).available &&
        !['queued', 'downloading', 'installing', 'downloaded'].includes(
          state.statuses[entry.profile.id]?.status ?? '',
        ),
    )
    .map((entry) => entry.profile.id)
  const selected = targets
    .filter((entry) => state.selected.includes(entry.profile.id) && eligible(entry))
    .map((entry) => entry.profile.id)
  const ready = targets
    .filter(
      (entry) =>
        state.selected.includes(entry.profile.id) &&
        !runtimeUpgradeBlocked(entry) &&
        state.statuses[entry.profile.id]?.status === 'downloaded',
    )
    .map((entry) => entry.profile.id)
  const releasePreviews = collectReleaseNotesPreviews(targets, state.releases)
  const canaryPlan = selectCanaryRolloutPlan(all, canaryId || undefined)
  const activeCanaryEntry = canaryRollout
    ? targets.find((entry) => entry.profile.id === canaryRollout.canaryId)
    : undefined
  const activeCanaryStatus = canaryRollout ? state.statuses[canaryRollout.canaryId] : undefined
  const activeCanaryRemaining = canaryRollout
    ? canaryRollout.remainingIds.filter((id) => all.includes(id))
    : []
  const canaryHealthGate = canaryRollout
    ? evaluateCanaryHealthGate({
        connected: activeCanaryEntry?.connected === true,
        installedVersion: activeCanaryEntry?.snapshot?.releaseVersion,
        expectedVersion: canaryRollout.expectedVersion,
        updateStillAvailable: activeCanaryEntry
          ? runtimeUpdate(activeCanaryEntry.snapshot, state.releases).available
          : true,
        error: activeCanaryStatus?.error,
      })
    : null
  const canarySucceeded =
    Boolean(canaryRollout) &&
    (canaryHealthGate?.ready === true || activeCanaryStatus?.status === 'complete')
  const canaryFailed = Boolean(canaryRollout && activeCanaryStatus?.error)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={!targets.length}>
          Computer updates
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] max-w-3xl flex-col overflow-hidden">
        <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden rounded-lg border bg-card/40 p-3">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div>
              <DialogTitle>Computer updates</DialogTitle>
              <DialogDescription>
                Update every eligible computer at once, or select a batch. Update all installs and
                restarts desktops automatically.
              </DialogDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={state.checking}
              onClick={() => void manager.check()}
            >
              {state.checking ? uiText('Checking…') : 'Check updates'}
            </Button>
          </div>
          {state.error && (
            <p role="alert" className="shrink-0 text-xs text-destructive">
              {state.error}
            </p>
          )}
          {releasePreviews.length > 0 && (
            <div className="shrink-0 rounded-md border border-border-hairline bg-surface-l2/70 px-3 py-2 text-xs">
              <Disclosure
                title={
                  <span className="font-medium">
                    Release notes preview ({releasePreviews.map((item) => item.version).join(', ')})
                  </span>
                }
              >
                <div className="mt-2 max-h-44 space-y-3 overflow-y-auto pr-1">
                  {releasePreviews.map((preview) => (
                    <div key={preview.version} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">{preview.version}</Badge>
                        <span className="text-muted-foreground">
                          Applies to: {preview.computerNames.join(', ')}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="ml-auto h-6 gap-1 px-2 text-micro"
                          onClick={() => {
                            void copyTextToClipboard(
                              `# Release ${preview.version}\n\n${preview.notes}\n`,
                            )
                              .then(() => {
                                setCopiedNotesVersion(preview.version)
                                setTimeout(
                                  () =>
                                    setCopiedNotesVersion((curr) =>
                                      curr === preview.version ? '' : curr,
                                    ),
                                  1500,
                                )
                              })
                              .catch(() => {})
                          }}
                        >
                          {copiedNotesVersion === preview.version ? (
                            <Check aria-hidden="true" className="size-3 text-status-success" />
                          ) : (
                            <Copy aria-hidden="true" className="size-3" />
                          )}
                          {copiedNotesVersion === preview.version
                            ? 'Copied notes'
                            : 'Copy release notes'}
                        </Button>
                      </div>
                      <MessageResponse baseURL={preview.url}>{preview.notes}</MessageResponse>
                    </div>
                  ))}
                </div>
              </Disclosure>
            </div>
          )}
          {canaryRollout && (
            <div
              role="status"
              className="shrink-0 space-y-2 rounded-md border border-primary/35 bg-primary/5 px-3 py-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-medium">
                    Canary-first rollout:{' '}
                    {activeCanaryEntry?.profile.name ?? canaryRollout.canaryId}
                  </p>
                  <p className="text-muted-foreground">
                    {canaryFailed
                      ? `Canary failed (${activeCanaryStatus?.error}). Remaining ${activeCanaryRemaining.length} computer(s) were not started.`
                      : canarySucceeded
                        ? `Canary update verified. Ready to roll out to ${activeCanaryRemaining.length} remaining computer(s).`
                        : `Updating canary first (${activeCanaryStatus?.status ?? 'starting'}) before touching ${activeCanaryRemaining.length} remaining computer(s).`}
                  </p>
                  {canaryHealthGate && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {canaryHealthGate.checks.map((check) => (
                        <Badge
                          key={check.label}
                          variant={check.ok ? 'secondary' : 'outline'}
                          className={`h-5 px-1.5 text-micro font-normal ${
                            check.ok ? 'text-status-success' : 'text-muted-foreground'
                          }`}
                        >
                          {check.label}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canarySucceeded && activeCanaryRemaining.length > 0 && (
                    <Button
                      size="sm"
                      disabled={!!state.busy.length}
                      onClick={() => {
                        const rest = activeCanaryRemaining
                        const opts = {
                          restartDesktops: canaryRollout.restartDesktops,
                          resumeInterrupted: canaryRollout.resumeInterrupted,
                        }
                        setCanaryRollout(null)
                        void manager.start(rest, opts)
                      }}
                    >
                      Roll out remaining ({activeCanaryRemaining.length})
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setCanaryRollout(null)}>
                    {canarySucceeded || canaryFailed ? 'Dismiss' : 'Cancel staged rollout'}
                  </Button>
                </div>
              </div>
            </div>
          )}
          <div className="min-h-0 flex-1 divide-y overflow-y-auto pr-1">
            {targets.map((entry) => {
              const id = entry.profile.id,
                update = runtimeUpdate(entry.snapshot, state.releases)
              const desktop = entry.snapshot?.releaseDistribution === 'desktop'
              const blocked = runtimeUpgradeBlocked(entry),
                status = state.statuses[id]
              const downloading = status?.status === 'downloading'
              const running = ['queued', 'downloading', 'installing'].includes(status?.status ?? '')
              const downloaded = desktop && status?.status === 'downloaded'
              return (
                <div key={id} className="flex gap-3 py-3">
                  <Checkbox
                    className="mt-1 shrink-0"
                    aria-label={`Select ${entry.profile.name} for update`}
                    checked={state.selected.includes(id)}
                    disabled={
                      !!state.busy.length ||
                      (!eligible(entry) && !downloaded && !state.selected.includes(id))
                    }
                    onCheckedChange={() => manager.toggle(id)}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium">
                      {entry.profile.name}{' '}
                      <span className="text-xs font-normal text-muted-foreground">
                        · {desktop ? 'Desktop' : 'Server'}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {update.installed ?? 'Version unknown'}
                      {update.available
                        ? ` → ${update.latest?.version}`
                        : update.installed && state.releases
                          ? ' · Up to date'
                          : ''}
                    </p>
                    {update.available && (
                      <Disclosure className="text-xs" title={<>What’s new</>}>
                        <div className="my-2">
                          <MessageResponse baseURL={update.latest?.url}>
                            {update.latest?.notes || 'Release notes are unavailable.'}
                          </MessageResponse>
                        </div>
                      </Disclosure>
                    )}
                    {blocked && <p className="text-xs text-muted-foreground">{blocked}</p>}
                    {running && (
                      <div
                        role="status"
                        aria-live="polite"
                        className="text-xs text-muted-foreground"
                      >
                        {downloading
                          ? `Downloading ${Math.round(status?.progress ?? 0)}%${status?.total ? ` · ${((status.transferred ?? 0) / 1048576).toFixed(1)} / ${(status.total / 1048576).toFixed(1)} MB` : ''}`
                          : status?.status === 'installing'
                            ? 'Installing and reconnecting…'
                            : 'Preparing update…'}
                        {downloading && (
                          <progress
                            className="mt-1 block h-1.5 w-full"
                            max={100}
                            value={status?.progress ?? 0}
                          />
                        )}
                      </div>
                    )}
                    {downloaded && (
                      <p role="status" className="text-xs text-primary">
                        Version {status?.version} downloaded. Restart when you’re ready.
                      </p>
                    )}
                    {status?.status === 'complete' && (
                      <p role="status" className="text-xs text-status-success">
                        Update complete
                      </p>
                    )}
                    {status?.error && (
                      <p role="alert" className="text-xs text-destructive">
                        {status.error}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {eligible(entry) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!state.busy.length}
                          onClick={() => void manager.start([id])}
                        >
                          {desktop ? 'Download update' : 'Update server'}
                        </Button>
                      )}
                      {downloaded && (
                        <Button
                          size="sm"
                          disabled={!!state.busy.length || !!blocked}
                          onClick={() => void manager.restart([id])}
                        >
                          Restart and install
                        </Button>
                      )}
                      {update.latest && blocked && (
                        <a
                          className="text-xs text-primary underline"
                          href={update.latest.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View release
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <Dialog open={confirmAll} onOpenChange={setConfirmAll}>
            <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
              <DialogTitle className="shrink-0">Update all computers</DialogTitle>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
                <DialogDescription>
                  Servers install and restart automatically. Desktops download, install and restart.
                  Running desktop threads are interrupted. Leave the box off to resume manually, or
                  enable it to resume automatically after this restart.
                </DialogDescription>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={resumeInterrupted}
                    onCheckedChange={(checked) => setResumeInterrupted(checked === true)}
                  />
                  Resume interrupted threads after restart
                </label>
              </div>
              <div className="flex shrink-0 justify-end gap-2">
                <Button variant="outline" onClick={() => setConfirmAll(false)}>
                  {uiText('Cancel')}
                </Button>
                <Button
                  disabled={!all.length || !!state.busy.length}
                  onClick={() => {
                    setConfirmAll(false)
                    void manager.start(all, { restartDesktops: true, resumeInterrupted })
                  }}
                >
                  Update and restart ({all.length})
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!all.length || state.checking || !!state.busy.length}
              onClick={() => {
                setResumeInterrupted(false)
                setConfirmAll(true)
              }}
            >
              Update all ({all.length})
            </Button>
            {all.length > 1 && canaryPlan && !canaryRollout && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <ChoicePicker
                  aria-label="Canary computer"
                  className="h-8 w-auto max-w-44 rounded-[var(--radius-control)] border border-border-default bg-surface-l2 px-2 text-xs"
                  value={canaryPlan.canaryId}
                  onValueChange={setCanaryId}
                >
                  {all.map((id) => {
                    const entry = targets.find((target) => target.profile.id === id)
                    return (
                      <option key={id} value={id}>
                        Canary: {entry?.profile.name ?? id}
                      </option>
                    )
                  })}
                </ChoicePicker>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={state.checking || !!state.busy.length}
                  onClick={() => {
                    const canaryTarget = targets.find(
                      (target) => target.profile.id === canaryPlan.canaryId,
                    )
                    const expectedVersion = canaryTarget
                      ? runtimeUpdate(canaryTarget.snapshot, state.releases).latest?.version
                      : undefined
                    setCanaryRollout({
                      canaryId: canaryPlan.canaryId,
                      expectedVersion,
                      remainingIds: canaryPlan.remainingIds,
                      restartDesktops: true,
                      resumeInterrupted,
                    })
                    void manager.start([canaryPlan.canaryId], {
                      restartDesktops: true,
                      resumeInterrupted,
                    })
                  }}
                >
                  Start canary rollout (1 + {canaryPlan.remainingIds.length})
                </Button>
              </div>
            )}
            <Button
              size="sm"
              disabled={!selected.length || !!state.busy.length}
              onClick={() => void manager.start(selected)}
            >
              {state.busy.length ? 'Starting updates…' : `Update selected (${selected.length})`}
            </Button>
            {!!ready.length && (
              <Button
                size="sm"
                variant="outline"
                disabled={!!state.busy.length}
                onClick={() => void manager.restart(ready)}
              >
                Restart selected desktops ({ready.length})
              </Button>
            )}
          </div>
          <p className="shrink-0 text-xs text-muted-foreground">
            Servers install and restart after downloading. Desktop updates include their bundled
            server. Other installs show host upgrade guidance.
          </p>
        </section>
      </DialogContent>
    </Dialog>
  )
}
