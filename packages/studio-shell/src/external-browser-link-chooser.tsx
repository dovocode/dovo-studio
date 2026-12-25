import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ExternalLink, Globe, Laptop, Lock, RotateCw, UserRound } from 'lucide-react'
import {
  previewUrl,
  randomUUID,
  runtimeComputerName,
  type RuntimeIcon as RuntimeIconName,
  type RuntimeProfile,
} from '@dovo/protocol'
import {
  useAppPreferences,
  updateAppPreferences,
  useStudioHost,
  useRemoteBrowserProfiles,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'

function parseLinkSummary(url: string) {
  try {
    const parsed = new URL(url)
    return {
      host: parsed.host || url,
      secure: parsed.protocol === 'https:',
      protocol: parsed.protocol.replace(/:$/, '').toUpperCase(),
    }
  } catch {
    return { host: '', secure: false, protocol: '' }
  }
}

function ProfileAvatar({ emoji }: { emoji?: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-sm leading-none text-ink-secondary transition-colors group-hover:border-border-default group-hover:text-ink-primary"
    >
      {emoji ? emoji : <UserRound className="size-3.5" />}
    </span>
  )
}

function RemoteComputerRow({
  profile,
  name,
  runtimeIcon,
  busy,
  choose,
}: {
  profile: RuntimeProfile
  name: string
  runtimeIcon?: RuntimeIconName
  busy: boolean
  choose: (profileId: string, runtimeId: string) => void
}) {
  const uiText = useInterfaceText()

  const catalog = useRemoteBrowserProfiles(profile)
  const profiles = catalog.profiles ?? []
  const disabled = busy || !catalog.connected || !!catalog.error

  if (catalog.loading && profiles.length === 0) {
    return (
      <div className="flex min-w-0 items-center gap-3 px-3.5 py-2.5">
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary"
        >
          <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-control font-medium text-ink-primary">
          {name}
        </span>
        <span role="status" className="shrink-0 text-micro text-ink-tertiary">
          Loading profiles…
        </span>
      </div>
    )
  }

  if (catalog.error) {
    return (
      <div className="flex min-w-0 flex-col gap-2 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary"
          >
            <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-control font-medium text-ink-primary">{name}</p>
            <p role="alert" className="break-words text-micro text-status-danger">
              {catalog.error}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 shrink-0 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-micro"
            disabled={busy}
            aria-label={`Retry profiles on ${name}`}
            onClick={() => void catalog.refresh()}
          >
            <RotateCw className="size-3" aria-hidden="true" />
            {uiText('Retry')}
          </Button>
        </div>
      </div>
    )
  }

  if (profiles.length === 1) {
    const item = profiles[0]!
    return (
      <button
        type="button"
        disabled={disabled}
        aria-label={`${item.name} · ${name}`}
        onClick={() => choose(item.id, profile.id)}
        className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[calc(var(--radius-card)-1px)] last:rounded-b-[calc(var(--radius-card)-1px)] hover:bg-surface-l2/80 focus-visible:bg-surface-l2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary transition-colors group-hover:border-border-default group-hover:text-ink-primary"
        >
          <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-control font-medium text-ink-primary">
          {name}
        </span>
        <span className="inline-flex max-w-32 shrink-0 items-center gap-1 truncate rounded-md border border-border-hairline bg-surface-l3/80 px-2 py-0.5 text-micro font-medium leading-none text-ink-secondary">
          {item.emoji && <span aria-hidden="true">{item.emoji}</span>}
          <span className="truncate">{item.name}</span>
        </span>
        <ArrowUpRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
        />
      </button>
    )
  }

  if (profiles.length > 1) {
    return (
      <div className="min-w-0 px-3.5 py-2.5">
        <div className="mb-2 flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary"
          >
            <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
          </span>
          <span className="min-w-0 truncate text-control font-medium text-ink-primary">{name}</span>
        </div>
        <div className="flex flex-wrap gap-1.5 pl-11">
          {profiles.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              aria-label={`${item.name} · ${name}`}
              onClick={() => choose(item.id, profile.id)}
              className="group inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l1 px-2.5 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-border-default hover:bg-surface-l2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
            >
              {item.emoji ? (
                <span aria-hidden="true" className="text-xs leading-none">
                  {item.emoji}
                </span>
              ) : (
                <UserRound
                  aria-hidden="true"
                  className="size-3 shrink-0 text-ink-tertiary group-hover:text-ink-primary"
                />
              )}
              <span className="truncate">{item.name}</span>
              <ArrowUpRight
                aria-hidden="true"
                className="size-3 shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
              />
            </button>
          ))}
        </div>
      </div>
    )
  }

  return null
}

/** OS links queue independently of in-app links and each selection creates its own tab. */
export function ExternalBrowserLinkChooser({
  subscribe,
  onOpen,
}: {
  subscribe: (listener: (url: string) => void) => () => void
  onOpen: (tabId: string) => void
}) {
  const { browser } = useStudioHost()
  const [links, setLinks] = useState<{ id: string; url: string }[]>([])
  useEffect(
    () =>
      subscribe((url) =>
        setLinks((previous) => [...previous, { id: randomUUID(), url: previewUrl(url) }]),
      ),
    [subscribe],
  )
  const link = links[0]
  if (!link || !browser) return null
  return (
    <ExternalBrowserLinkChooserDialog
      browser={browser}
      link={link}
      queuedCount={links.length}
      onOpen={onOpen}
      onConsume={(id) => setLinks((previous) => previous.filter((item) => item.id !== id))}
    />
  )
}

type ChooserConnectedRuntime = {
  profile: RuntimeProfile
  name: string
  runtimeIcon?: RuntimeIconName
}

type ChooserSlice = {
  localRuntimeId: string | null
  connectedRuntimes: ChooserConnectedRuntime[]
}

const selectChooserRuntimes = (store: WorkspaceContextValue): ChooserSlice => ({
  localRuntimeId: store.localRuntimeId,
  connectedRuntimes: (store.runtimes ?? [])
    .filter((runtime) => runtime.connected)
    .map((runtime) => ({
      profile: runtime.profile,
      name: runtimeComputerName(runtime),
      runtimeIcon: runtime.snapshot?.runtimeIcon,
    })),
})

const sameChooserRuntimes = (a: ChooserSlice, b: ChooserSlice) =>
  a.localRuntimeId === b.localRuntimeId &&
  a.connectedRuntimes.length === b.connectedRuntimes.length &&
  a.connectedRuntimes.every(
    (entry, index) =>
      entry.profile === b.connectedRuntimes[index]!.profile &&
      entry.name === b.connectedRuntimes[index]!.name &&
      entry.runtimeIcon === b.connectedRuntimes[index]!.runtimeIcon,
  )

function ExternalBrowserLinkChooserDialog({
  browser,
  link,
  queuedCount,
  onOpen,
  onConsume,
}: {
  browser: NonNullable<ReturnType<typeof useStudioHost>['browser']>
  link: { id: string; url: string }
  queuedCount: number
  onOpen: (tabId: string) => void
  onConsume: (id: string) => void
}) {
  const uiText = useInterfaceText()

  const { localRuntimeId, connectedRuntimes } = useSelectedWorkspace(
    selectChooserRuntimes,
    sameChooserRuntimes,
  )
  const { browserProfiles } = useAppPreferences()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const summary = useMemo(() => parseLinkSummary(link.url), [link.url])
  const localProfiles = browserProfiles.length
    ? browserProfiles
    : [{ id: 'default', name: 'Default', emoji: undefined }]

  const dismiss = () => {
    if (busy) return
    onConsume(link.id)
    setError('')
  }
  const choose = async (profileId: string, runtimeId?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (runtimeId && !connectedRuntimes.some((runtime) => runtime.profile.id === runtimeId))
        throw new Error('Reconnect to this computer before opening the link.')
      const opened = await browser({
        action: 'open-tab',
        key: `external:${link.id}`,
        tab: {
          id: link.id,
          url: link.url,
          title: '',
          kind: runtimeId ? 'remote' : 'web',
          profileId,
          runtimeId: runtimeId ?? localRuntimeId ?? undefined,
          visitedAt: Date.now(),
        },
      })
      updateAppPreferences({ browserWorkspaceEnabled: true })
      if (!opened?.focusedWindowId) onOpen(link.id)
      onConsume(link.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss()
      }}
    >
      <DialogContent className="studio-menu-surface flex max-h-[85dvh] max-w-md min-w-0 flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-default bg-[var(--surface-overlay-effective)] p-0 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]">
        <header className="flex shrink-0 items-center gap-3 border-b border-border-hairline bg-surface-l2/60 px-5 py-4 pr-16">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-accent">
            <ExternalLink className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="pr-0 text-sm font-semibold tracking-tight text-ink-primary">
              Open external link
            </DialogTitle>
            <p className="truncate text-xs text-ink-tertiary">
              Choose a browser profile or connected computer.
            </p>
          </div>
          {queuedCount > 1 && (
            <span className="shrink-0 rounded-full border border-border-hairline bg-surface-l3 px-2 py-0.5 text-micro font-medium tabular-nums text-ink-secondary">
              +{queuedCount - 1} more
            </span>
          )}
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden p-4 [&>*]:min-w-0">
          <DialogDescription asChild>
            <div className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 px-3.5 py-2.5">
              <span
                aria-hidden="true"
                className={
                  summary.secure
                    ? 'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-status-success-border bg-status-success-soft text-status-success'
                    : 'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-secondary'
                }
              >
                {summary.secure ? <Lock className="size-3.5" /> : <Globe className="size-3.5" />}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                {summary.host && (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <p className="min-w-0 truncate text-xs font-medium text-ink-primary">
                      {summary.host}
                    </p>
                    {summary.protocol && (
                      <span className="shrink-0 rounded-md border border-border-hairline bg-surface-l3 px-1.5 py-0.5 text-micro font-medium leading-none tracking-wide text-ink-tertiary">
                        {summary.protocol}
                      </span>
                    )}
                  </div>
                )}
                <p className="max-h-20 overflow-y-auto font-mono text-micro leading-4 text-ink-tertiary [overflow-wrap:anywhere]">
                  {link.url}
                </p>
              </div>
            </div>
          </DialogDescription>

          <section className="min-w-0 space-y-1.5">
            <h3 className="flex items-center gap-1.5 px-1 text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
              <Laptop className="size-3 shrink-0" aria-hidden="true" />
              {uiText('On this computer')}
            </h3>
            <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/30">
              {localProfiles.map((profile, index) => (
                <button
                  key={profile.id}
                  type="button"
                  disabled={busy}
                  aria-label={`${profile.name} · This computer`}
                  onClick={() => void choose(profile.id)}
                  className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[calc(var(--radius-card)-1px)] last:rounded-b-[calc(var(--radius-card)-1px)] hover:bg-surface-l2/80 focus-visible:bg-surface-l2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
                >
                  <ProfileAvatar emoji={profile.emoji} />
                  <span className="min-w-0 flex-1 truncate text-control font-medium text-ink-primary">
                    {profile.name}
                  </span>
                  {index === 0 && (
                    <span className="shrink-0 rounded-full border border-border-hairline bg-surface-l3 px-2 py-0.5 text-micro font-medium leading-none text-ink-accent">
                      Primary
                    </span>
                  )}
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
                  />
                </button>
              ))}
            </div>
          </section>

          {connectedRuntimes.length > 0 && (
            <section className="min-w-0 space-y-1.5">
              <h3 className="flex items-center gap-1.5 px-1 text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
                <Globe className="size-3 shrink-0" aria-hidden="true" />
                Remote browsers
                <span className="tabular-nums opacity-70">{connectedRuntimes.length}</span>
              </h3>
              <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/30">
                {connectedRuntimes.map((runtime) => (
                  <RemoteComputerRow
                    key={runtime.profile.id}
                    profile={runtime.profile}
                    name={runtime.name}
                    runtimeIcon={runtime.runtimeIcon}
                    busy={busy}
                    choose={(profileId, runtimeId) => void choose(profileId, runtimeId)}
                  />
                ))}
              </div>
            </section>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-[var(--radius-inner)] border border-status-danger-border bg-status-danger-soft px-3 py-2 break-words text-xs text-status-danger"
            >
              {error}
            </p>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border-hairline bg-surface-l1/60 px-5 py-3">
          <div className="min-w-0">
            {queuedCount > 1 && (
              <p role="status" className="truncate text-micro tabular-nums text-ink-tertiary">
                {queuedCount} links waiting
              </p>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 rounded-[var(--radius-control)] px-2.5 text-xs"
            disabled={busy}
            onClick={dismiss}
          >
            Cancel this link
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
