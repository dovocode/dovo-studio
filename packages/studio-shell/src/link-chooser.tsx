import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useCallback, useEffect, useRef } from 'react'
import {
  linkActions,
  useLinkController,
  type LinkAction,
  type LinkOptions,
  type LinkOrigin,
  type LinkTarget,
} from '@dovo/studio-core/links'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import { ArrowUpRight, Copy, ExternalLink, GitPullRequest, Globe, Link2, Lock } from 'lucide-react'

type Adapters = {
  origin: () => LinkOrigin
  targets: (url: string, origin: LinkOrigin) => LinkTarget[]
  details: (target: LinkTarget) => unknown
  browser?: (url: string) => unknown
  external: (url: string) => unknown
  onError: (error: unknown) => void
}

function summarizeLink(url: string) {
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

function actionSubtitle(action: LinkAction): string {
  switch (action.kind) {
    case 'details':
      return 'View directly in Dovo Studio'
    case 'browser':
      return 'Open in your Dovo browser workspace'
    case 'external':
      return 'Open in your system default browser'
    case 'copy':
      return 'Copy full address to clipboard'
    default:
      return ''
  }
}

function ActionIcon({ kind }: { kind: LinkAction['kind'] }) {
  switch (kind) {
    case 'browser':
      return <Globe className="size-3.5" aria-hidden="true" />
    case 'copy':
      return <Copy className="size-3.5" aria-hidden="true" />
    case 'details':
      return <GitPullRequest className="size-3.5" aria-hidden="true" />
    default:
      return <ExternalLink className="size-3.5" aria-hidden="true" />
  }
}

export function useLinkChooser(adapters: Adapters) {
  const uiText = useInterfaceText()

  const latest = useRef(adapters)
  latest.current = adapters
  const { controller, pending } = useLinkController()
  const getLinkActions = useCallback((url: string, options?: LinkOptions) => {
    const host = latest.current
    const origin = { ...host.origin(), ...options?.origin }
    return linkActions(
      url,
      host.targets(url, origin),
      {
        details: (target) => options?.details?.(target) || host.details(target),
        browser: options?.browser ?? host.browser,
        external: host.external,
        copy: copyTextToClipboard,
      },
      options?.actions,
    )
  }, [])
  const openLink = useCallback(
    (url: string, options?: LinkOptions) => {
      controller.open({
        url,
        signal: options?.signal,
        onError: latest.current.onError,
        actions: getLinkActions(url, options),
      })
    },
    [controller, getLinkActions],
  )
  const cancel = useCallback(() => controller.cancel(), [controller])
  useEffect(() => {
    if (pending?.closing) controller.dismissed(pending.request)
  }, [pending, controller])
  const summary = pending ? summarizeLink(pending.request.url) : null
  return {
    openLink,
    cancel,
    getLinkActions,
    dialog: pending && summary && (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) controller.dismissed(pending.request)
        }}
      >
        <DialogContent className="studio-menu-surface flex max-h-[85dvh] max-w-md min-w-0 flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-default bg-[var(--surface-overlay-effective)] p-0 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]">
          <header className="flex shrink-0 items-center gap-3 border-b border-border-hairline bg-surface-l2/60 px-5 py-4 pr-16">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-accent">
              <Link2 className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="pr-0 text-sm font-semibold tracking-tight text-ink-primary">
                {uiText('Open link')}
              </DialogTitle>
              <p className="truncate text-xs text-ink-tertiary">
                Choose where to open this address.
              </p>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overflow-x-hidden p-4 [&>*]:min-w-0">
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
                    {pending.request.url}
                  </p>
                </div>
              </div>
            </DialogDescription>

            <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/30">
              {pending.request.actions.map((action, index) => {
                const subtitle = actionSubtitle(action)
                const isPrimary = index === 0 && action.kind !== 'copy'
                return (
                  <button
                    key={action.id}
                    type="button"
                    aria-label={action.label}
                    disabled={pending.busy || action.disabled}
                    onClick={() =>
                      controller.select(pending.request, action.id, () =>
                        controller.dismissed(pending.request),
                      )
                    }
                    className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[calc(var(--radius-card)-1px)] last:rounded-b-[calc(var(--radius-card)-1px)] hover:bg-surface-l2/80 focus-visible:bg-surface-l2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span
                      aria-hidden="true"
                      className={
                        isPrimary
                          ? 'inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-default bg-surface-l3 text-ink-accent transition-colors group-hover:bg-surface-l1'
                          : 'inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary transition-colors group-hover:border-border-default group-hover:text-ink-primary'
                      }
                    >
                      <ActionIcon kind={action.kind} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-control font-medium text-ink-primary">
                        {action.label}
                      </span>
                      {subtitle && (
                        <span
                          aria-hidden="true"
                          className="block truncate text-micro text-ink-tertiary"
                        >
                          {subtitle}
                        </span>
                      )}
                    </span>
                    <ArrowUpRight
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
                    />
                  </button>
                )
              })}
            </div>

            {pending.error && (
              <p
                role="alert"
                className="rounded-[var(--radius-inner)] border border-status-danger-border bg-status-danger-soft px-3 py-2 text-xs text-status-danger"
              >
                {pending.error}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    ),
  }
}
