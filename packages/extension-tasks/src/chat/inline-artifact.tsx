import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { CodeXml, Eye, FoldHorizontal, Layers, RotateCw, UnfoldHorizontal } from 'lucide-react'
import {
  artifactLabel,
  artifactPreviewHtml,
  artifactResponseSchema,
  artifactBundleSource,
  isInteractiveArtifactFormat,
  type Artifact,
  type ArtifactReference,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, IconButton, MessageResponse, cn } from '@dovo/studio-ui'
import { FloatingPreview, type PreviewPlacement } from '../detail/floating-preview'
import { useArtifactPreviewTheme } from './preview-theme'
import { ArtifactIcon } from './artifact-presentation'
import { ArtifactSharedBadge } from './artifact-shared-badge'
import {
  ArtifactSignalConfirmationBanner,
  useArtifactSignalBridge,
} from './artifact-signals-bridge'

const selectInlineArtifact = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
})

export function InlineArtifact({
  reference,
  onOpen,
}: {
  reference: ArtifactReference
  onOpen: () => void
}) {
  const uiText = useInterfaceText()

  const { request, connected } = useSelectedWorkspace(selectInlineArtifact)
  const previewTheme = useArtifactPreviewTheme()
  const root = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const signalBridge = useArtifactSignalBridge(reference.taskId, iframeRef)
  const [visible, setVisible] = useState(false)
  const [artifact, setArtifact] = useState<Artifact>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [source, setSource] = useState(false)
  const [placement, setPlacement] = useState<PreviewPlacement>('inline')
  const [wideConstrained, setWideConstrained] = useState(false)
  useEffect(() => {
    const element = root.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) return
    let disposed = false
    setError('')
    setArtifact(undefined)
    if (!connected) {
      setError('Reconnect the computer to load this preview.')
      return
    }
    void request(
      '/api/artifacts/read',
      { taskId: reference.taskId, id: reference.id, revision: reference.revision },
      artifactResponseSchema,
    )
      .then(({ artifact }) => {
        if (!disposed) setArtifact(artifact)
      })
      .catch((cause: unknown) => {
        if (!disposed) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      disposed = true
    }
  }, [request, connected, visible, reference.taskId, reference.id, reference.revision, reload])
  const sourceArtifact = artifact
    ? artifactBundleSource(artifact, artifact.entrypoint ?? '')
    : undefined
  const interactive = isInteractiveArtifactFormat(artifact?.format)
  return (
    <div
      ref={root}
      className="my-3 min-w-0 overflow-visible rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 shadow-2xs"
      data-inline-artifact={reference.id}
      data-chat-wide-surface={interactive && placement === 'inline' ? 'html' : undefined}
      data-wide-constrained={wideConstrained ? 'true' : undefined}
    >
      <FloatingPreview
        title={reference.title}
        topLayer
        placement={placement}
        onPlacementChange={setPlacement}
        onClose={placement === 'inline' ? undefined : () => setPlacement('inline')}
        actions={
          <>
            <ArtifactSharedBadge artifact={reference} />
            {interactive && placement === 'inline' && (
              <IconButton
                label={wideConstrained ? 'Expand to available width' : 'Fit to thread width'}
                className={cn(
                  'studio-chat-wide-toggle size-7 shrink-0',
                  !wideConstrained && 'studio-selected-surface',
                )}
                aria-pressed={!wideConstrained}
                onClick={() => setWideConstrained((value) => !value)}
              >
                {wideConstrained ? <UnfoldHorizontal size={14} /> : <FoldHorizontal size={14} />}
              </IconButton>
            )}
            <IconButton
              label={source ? 'Show rendered artifact' : 'View artifact source'}
              className={cn('size-7 shrink-0', source && 'studio-selected-surface')}
              aria-pressed={source}
              onClick={() => setSource((value) => !value)}
            >
              {source ? <Eye size={14} /> : <CodeXml size={14} />}
            </IconButton>
            <IconButton
              label={`Open artifact ${reference.title}`}
              className="size-7 shrink-0"
              onClick={onOpen}
            >
              <Layers size={14} />
            </IconButton>
          </>
        }
      >
        {!artifact && !error && (
          <p role="status" className="p-4 text-xs text-muted-foreground">
            Loading preview…
          </p>
        )}
        {error && (
          <div role="alert" className="p-4 text-xs text-destructive">
            <p>{error}</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={!connected}
              onClick={() => setReload((value) => value + 1)}
            >
              <RotateCw size={14} />
              Retry preview
            </Button>
          </div>
        )}
        {artifact && (
          <>
            {interactive && (
              <iframe
                ref={iframeRef}
                title={artifact.title}
                sandbox="allow-scripts allow-downloads"
                referrerPolicy="no-referrer"
                srcDoc={artifactPreviewHtml(artifact.content, previewTheme)}
                onLoad={signalBridge.onIframeLoad}
                className={source ? 'hidden' : 'min-h-0 w-full flex-1 border-0 bg-background'}
              />
            )}
            {(source || artifact.format === 'code') && (
              <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-xs">
                <code>{sourceArtifact?.content}</code>
              </pre>
            )}
            {!source && artifact.format === 'markdown' && (
              <div className="min-h-0 flex-1 overflow-auto px-5 py-4 text-sm">
                <MessageResponse>{artifact.content}</MessageResponse>
              </div>
            )}
          </>
        )}
      </FloatingPreview>
      <ArtifactSignalConfirmationBanner
        pendingAction={signalBridge.pendingAction}
        confirmBusy={signalBridge.confirmBusy}
        onConfirm={signalBridge.confirmPendingAction}
        onCancel={signalBridge.cancelPendingAction}
      />
      <div className="flex items-center justify-between gap-2 rounded-b-[var(--radius-card)] border-t border-border-hairline bg-surface-l2/60 px-3.5 py-1.5 text-micro text-ink-tertiary">
        <span className="flex min-w-0 items-center gap-1.5">
          <ArtifactIcon format={reference.format} className="size-3.5 shrink-0" />
          <span className="truncate font-medium text-ink-secondary">
            {artifactLabel(reference)}
          </span>
        </span>
        <span className="shrink-0 tabular-nums">
          {uiText('Version')} {reference.revision}
        </span>
      </div>
    </div>
  )
}
