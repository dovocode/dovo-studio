import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Suspense, useState, type ComponentType } from 'react'
import type { StudioViewProps } from '@dovo/studio-core'
import { encodeWorkTarget } from '@dovo/protocol'
import type { LinkTarget } from '@dovo/studio-core/links'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ErrorBoundary,
} from '@dovo/studio-ui'
import { ArrowUpRight, ExternalLink } from 'lucide-react'

export function PipelineLinkDialog({
  target,
  View,
  onClose,
  onDetails,
  onExternal,
}: {
  target: LinkTarget
  View?: ComponentType<StudioViewProps>
  onClose: () => void
  onDetails: () => void
  onExternal?: (url: string) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const [error, setError] = useState('')
  if (target.kind !== 'pipeline') return null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex h-[85dvh] max-h-[900px] w-[calc(100vw-24px)] max-w-5xl flex-col gap-0 overflow-hidden border-border-hairline bg-surface-l1 p-0 sm:max-w-5xl">
        <DialogHeader className="flex shrink-0 flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b border-border-hairline bg-surface-l2/60 px-5 py-3 pr-14 text-left">
          <div className="min-w-0 flex-1 space-y-0.5">
            <DialogTitle className="text-sm font-semibold text-ink-primary">
              {uiText('Pipeline preview')}
            </DialogTitle>
            <DialogDescription className="truncate text-xs text-ink-secondary">
              {target.label}
            </DialogDescription>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={onDetails}
            >
              <ArrowUpRight className="size-3.5" />
              {uiText('Open details')}
            </Button>
            <a
              data-dovo-external
              href={target.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-default hover:bg-control-hover hover:text-ink-primary"
              onClick={
                onExternal
                  ? (event) => {
                      event.preventDefault()
                      void onExternal(target.url).catch((cause: unknown) => setError(String(cause)))
                    }
                  : undefined
              }
            >
              <ExternalLink className="size-3.5" />
              {uiText('Open URL')}
            </a>
          </div>
          {error && (
            <p role="alert" className="w-full text-xs text-destructive">
              {error}
            </p>
          )}
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col">
          <ErrorBoundary>
            <Suspense
              fallback={
                <p role="status" className="p-5 text-sm text-muted-foreground">
                  {uiText('Loading pipeline…')}
                </p>
              }
            >
              {View ? (
                <View
                  entityId={encodeWorkTarget({
                    runtimeId: target.runtimeId,
                    repositoryId: target.repositoryId,
                    id: target.itemId,
                    url: target.url,
                  })}
                  preview
                  onClose={onClose}
                />
              ) : (
                <p role="status" className="p-5 text-sm">
                  The pipeline viewer is unavailable. Open the URL to view this run.
                </p>
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </DialogContent>
    </Dialog>
  )
}
