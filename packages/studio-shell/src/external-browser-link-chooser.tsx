import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Globe, Laptop, Lock, RotateCw, UserRound } from 'lucide-react'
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
    }
  } catch {
    return { host: '', secure: false }
  }
}

function ProfileAvatar({ emoji }: { emoji?: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary/70 text-sm leading-none text-muted-foreground"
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
  const catalog = useRemoteBrowserProfiles(profile)
  const profiles = catalog.profiles ?? []
  const disabled = busy || !catalog.connected || !!catalog.error

  if (catalog.loading && profiles.length === 0) {
    return (
      <div className="flex min-w-0 items-center gap-2.5 px-3 py-2.5">
        <span
          aria-hidden="true"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary/60 text-muted-foreground"
        >
          <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
          {name}
        </span>
        <span role="status" className="shrink-0 text-xs text-muted-foreground">
          Loading profiles…
        </span>
      </div>
    )
  }

  if (catalog.error) {
    return (
      <div className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary/60 text-muted-foreground"
          >
            <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-foreground">{name}</p>
            <p role="alert" className="break-words text-xs text-destructive">
              {catalog.error}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
            disabled={busy}
            aria-label={`Retry profiles on ${name}`}
            onClick={() => void catalog.refresh()}
          >
            <RotateCw className="size-3" aria-hidden="true" />
            Retry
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
        className="group flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left transition-colors first:rounded-t-[11px] last:rounded-b-[11px] hover:bg-accent/55 focus-visible:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary/60 text-muted-foreground transition-colors group-hover:bg-secondary group-hover:text-foreground"
        >
          <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
          {name}
        </span>
        <span className="inline-flex max-w-32 shrink-0 items-center gap-1 truncate rounded-md bg-secondary/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {item.emoji && <span aria-hidden="true">{item.emoji}</span>}
          <span className="truncate">{item.name}</span>
        </span>
        <ArrowUpRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
        />
      </button>
    )
  }

  if (profiles.length > 1) {
    return (
      <div className="min-w-0 px-3 py-2.5">
        <div className="mb-2 flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary/60 text-muted-foreground"
          >
            <RuntimeIcon icon={runtimeIcon} className="size-3.5" />
          </span>
          <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{name}</span>
        </div>
        <div className="flex flex-wrap gap-1.5 pl-9">
          {profiles.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              aria-label={`${item.name} · ${name}`}
              onClick={() => choose(item.id, profile.id)}
              className="group inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-border hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {item.emoji ? (
                <span aria-hidden="true" className="text-xs leading-none">
                  {item.emoji}
                </span>
              ) : (
                <UserRound
                  aria-hidden="true"
                  className="size-3 shrink-0 text-muted-foreground group-hover:text-foreground"
                />
              )}
              <span className="truncate">{item.name}</span>
              <ArrowUpRight
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground/60 group-hover:text-foreground"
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
      await browser({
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
      onOpen(link.id)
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
      <DialogContent className="flex max-h-[85dvh] max-w-md min-w-0 flex-col gap-0 overflow-hidden p-0">
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden p-5 [&>*]:min-w-0">
          <div className="space-y-3">
            <DialogTitle className="pr-8">Open external link</DialogTitle>
            <DialogDescription asChild>
              <div className="flex min-w-0 items-start gap-2.5 rounded-xl border border-border/60 bg-muted/40 px-3 py-2.5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                >
                  {summary.secure ? <Lock className="size-3.5" /> : <Globe className="size-3.5" />}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  {summary.host && (
                    <p className="truncate text-xs font-medium text-foreground">{summary.host}</p>
                  )}
                  <p className="font-mono text-[11px] leading-4 text-muted-foreground [overflow-wrap:anywhere]">
                    {link.url}
                  </p>
                </div>
              </div>
            </DialogDescription>
          </div>

          <section className="min-w-0 space-y-1.5">
            <h3 className="flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Laptop className="size-3 shrink-0" aria-hidden="true" />
              On this computer
            </h3>
            <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-card/40">
              {localProfiles.map((profile, index) => (
                <button
                  key={profile.id}
                  type="button"
                  disabled={busy}
                  aria-label={`${profile.name} · This computer`}
                  onClick={() => void choose(profile.id)}
                  className="group flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left transition-colors first:rounded-t-[11px] last:rounded-b-[11px] hover:bg-accent/55 focus-visible:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  <ProfileAvatar emoji={profile.emoji} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                    {profile.name}
                  </span>
                  {index === 0 && (
                    <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      Primary
                    </span>
                  )}
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                  />
                </button>
              ))}
            </div>
          </section>

          {connectedRuntimes.length > 0 && (
            <section className="min-w-0 space-y-1.5">
              <h3 className="flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <Globe className="size-3 shrink-0" aria-hidden="true" />
                Remote browsers
                <span className="tabular-nums opacity-70">{connectedRuntimes.length}</span>
              </h3>
              <div className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-card/40">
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
            <p role="alert" className="break-words text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-5 py-3.5">
          <div className="min-w-0">
            {queuedCount > 1 && (
              <p role="status" className="truncate text-xs text-muted-foreground">
                {queuedCount} links waiting
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" disabled={busy} onClick={dismiss}>
            Cancel this link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
