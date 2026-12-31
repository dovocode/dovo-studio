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
  Button,
  Checkbox,
  MessageResponse,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'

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
          <div className="flex shrink-0 flex-wrap gap-2">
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
