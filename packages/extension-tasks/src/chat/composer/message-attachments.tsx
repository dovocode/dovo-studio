import { ImageViewer } from '@dovo/studio-ui/image-viewer'
import { useImageRead } from '../use-image-read'
import { ImageOcr } from './image-ocr'
import {
  attachmentDocumentKind,
  attachmentTextPreview,
  taskImageReadSchema,
  type AttachmentRead,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { EditChatImage } from './chat-image-edit-context'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ConversationVisibilityContext } from '../conversation-visibility'
import { File, FileImage, X, Pencil } from 'lucide-react'
import {
  attachmentReadSchema,
  isImageAttachment,
  fileSizeLabel,
  type Attachment,
} from '@dovo/studio-core'

export function estimateAttachmentTokens(
  file: Attachment,
  dimensions?: { width: number; height: number },
): number {
  if (isImageAttachment(file)) {
    if (dimensions && dimensions.width > 0 && dimensions.height > 0) {
      const tiles =
        Math.ceil(Math.min(dimensions.width, 2048) / 512) *
        Math.ceil(Math.min(dimensions.height, 2048) / 512)
      return 85 + tiles * 170
    }
    return Math.max(255, Math.min(1600, Math.round(file.size / 400)))
  }
  if (/^audio\//.test(file.mime)) return Math.max(100, Math.round(file.size / 320))
  if (file.mime === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    return Math.max(200, Math.round(file.size / 14))
  }
  return Math.max(1, Math.round(file.size / 4))
}

export function formatTokenEstimate(tokens: number): string {
  if (tokens >= 1000) return `~${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}k tok`
  return `~${tokens} tok`
}

function attachmentKindLabel(file: Attachment): string {
  if (file.mime === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'PDF'
  if (/^audio\//.test(file.mime)) return 'Audio'
  if (/^video\//.test(file.mime)) return 'Video'
  if (isImageAttachment(file)) return 'Image'
  const ext = file.name.split('.').pop()?.toUpperCase()
  return ext && ext.length <= 6 && ext !== file.name.toUpperCase() ? ext : 'File'
}
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  MessageResponse,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dovo/studio-ui'
const selectMessageAttachmentsWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  documentAttachmentPreviewSupported: store.snapshot?.documentAttachmentPreviewSupported === true,
})
const selectAttachmentThumbnailWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  connection: store.connection,
})
export function MessageAttachments({
  taskId,
  files = [],
  remove,
  edit,
  disabled,
  previews,
  compact = false,
  attachText,
}: {
  taskId: string
  compact?: boolean
  attachText?: (text: string, name: string) => Promise<void>
  files?: Attachment[]
  remove?: (id: string) => Promise<void>
  edit?: (id: string) => Promise<void>
  previews?: Map<string, string>
  disabled?: boolean
}) {
  const { request, connected, documentAttachmentPreviewSupported } = useSelectedWorkspace(
    selectMessageAttachmentsWorkspace,
  )
  const visible = useContext(ConversationVisibilityContext)
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const generation = useRef(0)
  const [preview, setPreview] = useApplicationState<AttachmentRead | null>(null),
    [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false)
  const [imageDims, setImageDims] = useState<Record<string, { width: number; height: number }>>({})
  const recordImageDims = (id: string, width: number, height: number) => {
    if (!width || !height) return
    setImageDims((prev) =>
      prev[id]?.width === width && prev[id]?.height === height
        ? prev
        : { ...prev, [id]: { width, height } },
    )
  }
  const totalEstimatedTokens = useMemo(
    () => files.reduce((sum, file) => sum + estimateAttachmentTokens(file, imageDims[file.id]), 0),
    [files, imageDims],
  )
  const text = useMemo(
    () =>
      preview &&
      preview.documentPreview === undefined &&
      !isImageAttachment(preview.attachment) &&
      !/^(audio|video)\//.test(preview.attachment.mime)
        ? attachmentTextPreview(preview.attachment.name, preview.data)
        : undefined,
    [preview],
  )
  const open = async (file: Attachment) => {
    const current = generation.current
    setBusy(true)
    setError('')
    try {
      const result = await request(
        '/api/attachments/read',
        {
          taskId,
          id: file.id,
          ...(documentAttachmentPreviewSupported && attachmentDocumentKind(file.name)
            ? { previewDocument: true }
            : {}),
        },
        attachmentReadSchema,
      )
      if (generation.current === current && !document.hidden && visibleRef.current)
        setPreview(result)
    } catch (error) {
      setError(String(error))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!visible) {
      generation.current++
      setPreview((current) =>
        current && /^(audio|video)\//.test(current.attachment.mime) ? null : current,
      )
    }
  }, [visible])
  useEffect(() => {
    setPreview(null)
    return () => {
      generation.current++
    }
  }, [taskId])
  useEffect(() => {
    if (!busy && !preview) return
    const closeMedia = () => {
      generation.current++
      setPreview((current) =>
        current && /^(audio|video)\//.test(current.attachment.mime) ? null : current,
      )
    }
    const onVisibility = () => {
      if (document.hidden) closeMedia()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', closeMedia)
    onVisibility()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', closeMedia)
    }
  }, [busy, preview])
  if (!files.length) return null
  return (
    <div
      data-compact-attachments={compact || undefined}
      className={`flex min-w-0 ${compact ? 'flex-row items-center gap-2 py-0.5' : 'flex-col gap-1 py-0.5'}`}
      aria-label={remove ? 'Draft attachments' : 'Message attachments'}
    >
      {compact && (
        <span className="sr-only">
          {files.length} {files.length === 1 ? 'file' : 'files'} (
          {formatTokenEstimate(totalEstimatedTokens)})
        </span>
      )}
      <div
        className={
          compact
            ? 'flex min-w-0 flex-1 flex-row flex-wrap items-center gap-2'
            : 'flex max-h-40 min-w-0 flex-col gap-1 overflow-y-auto overscroll-contain'
        }
      >
        {files.map((file) => {
          const isImage = isImageAttachment(file)
          const dims = imageDims[file.id]
          const estTokens = formatTokenEstimate(estimateAttachmentTokens(file, dims))
          const kindLabel = attachmentKindLabel(file)
          const metaLine = [
            kindLabel,
            fileSizeLabel(file.size),
            dims ? `${dims.width}×${dims.height}` : '',
            estTokens,
          ]
            .filter(Boolean)
            .join(' · ')
          const canEditImage =
            !!edit && ['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)
          if (compact && isImage) {
            return (
              <div
                key={file.id}
                className="group relative size-16 shrink-0 rounded-[var(--radius-control)]"
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="block size-full overflow-hidden rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-40"
                      disabled={!connected || busy || disabled}
                      onClick={() => void open(file)}
                      aria-label={`Preview ${file.name}`}
                    >
                      {previews?.get(file.id) ? (
                        <img
                          src={previews.get(file.id)}
                          alt={file.name}
                          className="size-full object-cover"
                          onLoad={(event) =>
                            recordImageDims(
                              file.id,
                              event.currentTarget.naturalWidth,
                              event.currentTarget.naturalHeight,
                            )
                          }
                        />
                      ) : (
                        <AttachmentThumbnail
                          taskId={taskId}
                          file={file}
                          compact
                          onDimensions={(w, h) => recordImageDims(file.id, w, h)}
                        />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{`${file.name} · ${metaLine}`}</TooltipContent>
                </Tooltip>
                <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-b-[inherit] bg-background/85 text-center text-micro font-medium tabular-nums text-foreground transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 [@media(pointer:coarse)]:hidden">
                  {dims ? `${dims.width}×${dims.height}` : estTokens}
                </span>
                {remove && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="group/remove absolute right-0 top-0 flex size-6 items-center justify-center rounded-full text-foreground/85 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 [@media(pointer:coarse)]:size-7"
                        aria-label={`Remove ${file.name}`}
                        disabled={!connected || busy || disabled}
                        onClick={() => void remove(file.id)}
                      >
                        <span className="flex size-4.5 items-center justify-center rounded-full bg-background/90 transition-colors group-hover/remove:bg-background group-hover/remove:text-destructive">
                          <X className="size-3" />
                        </span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{`Remove ${file.name}`}</TooltipContent>
                  </Tooltip>
                )}
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-0.5 rounded-b-[inherit] bg-background/90 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100">
                  <ImageOcr
                    compact
                    taskId={taskId}
                    file={file}
                    disabled={disabled || busy}
                    attachText={attachText}
                  />
                  {canEditImage && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-6 shrink-0 rounded-md p-0 text-foreground/85 hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:size-7"
                          aria-label={`Edit ${file.name}`}
                          disabled={!connected || busy || disabled}
                          onClick={() => void edit(file.id)}
                        >
                          <Pencil className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{`Edit ${file.name}`}</TooltipContent>
                    </Tooltip>
                  )}
                </div>
              </div>
            )
          }
          if (compact) {
            return (
              <div
                key={file.id}
                className="relative flex h-10 min-w-0 max-w-52 items-center rounded-[var(--radius-control)] transition-colors hover:bg-control-hover"
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="flex size-full min-w-0 items-center gap-2 rounded-[inherit] pl-2 pr-8 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-40"
                      disabled={!connected || busy || disabled}
                      onClick={() => void open(file)}
                      aria-label={`Preview ${file.name}`}
                    >
                      <span className="shrink-0 text-muted-foreground">
                        <File className="size-4" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-xs font-medium text-foreground">
                          {file.name}
                        </span>
                        <span className="truncate text-micro tabular-nums text-muted-foreground">
                          {metaLine}
                        </span>
                      </span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{`${file.name} · ${metaLine}`}</TooltipContent>
                </Tooltip>
                {remove && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="absolute right-1 top-1/2 -translate-y-1/2 flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 [@media(pointer:coarse)]:size-7"
                        aria-label={`Remove ${file.name}`}
                        disabled={!connected || busy || disabled}
                        onClick={() => void remove(file.id)}
                      >
                        <X className="size-3" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{`Remove ${file.name}`}</TooltipContent>
                  </Tooltip>
                )}
              </div>
            )
          }
          return (
            <div
              key={file.id}
              className="flex w-full min-w-0 shrink-0 items-center border-b border-border-hairline px-1 last:border-0"
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 [@media(pointer:coarse)]:min-h-11"
                    disabled={!connected || busy || disabled}
                    onClick={() => void open(file)}
                    aria-label={`Preview ${file.name}`}
                  >
                    {isImage ? (
                      previews?.get(file.id) ? (
                        <img
                          src={previews.get(file.id)}
                          alt={file.name}
                          className="size-7 shrink-0 rounded-md object-cover"
                          onLoad={(event) =>
                            recordImageDims(
                              file.id,
                              event.currentTarget.naturalWidth,
                              event.currentTarget.naturalHeight,
                            )
                          }
                        />
                      ) : (
                        <AttachmentThumbnail
                          taskId={taskId}
                          file={file}
                          compact={false}
                          onDimensions={(w, h) => recordImageDims(file.id, w, h)}
                        />
                      )
                    ) : (
                      <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground">
                        <File className="size-4" />
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-control font-medium">
                        {file.name}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {metaLine}
                      </span>
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>{`${file.name} · ${metaLine}`}</TooltipContent>
              </Tooltip>
              {isImage && (
                <ImageOcr
                  taskId={taskId}
                  file={file}
                  disabled={disabled || busy}
                  attachText={attachText}
                />
              )}
              {canEditImage && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0 rounded-md text-muted-foreground [@media(pointer:coarse)]:size-11"
                  aria-label={`Edit ${file.name}`}
                  disabled={!connected || busy || disabled}
                  onClick={() => void edit(file.id)}
                >
                  <Pencil className="size-3.5" />
                </Button>
              )}
              {!remove && isImage && (
                <EditChatImage
                  compact
                  source={{ taskId, attachmentId: file.id }}
                  label={file.name}
                />
              )}
              {remove && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0 rounded-md text-muted-foreground [@media(pointer:coarse)]:size-11"
                  aria-label={`Remove ${file.name}`}
                  disabled={!connected || busy || disabled}
                  onClick={() => void remove(file.id)}
                >
                  <X className="size-3.5" />
                </Button>
              )}
            </div>
          )
        })}
      </div>
      {!!error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="flex max-h-[85dvh] max-w-[var(--chat-max)] flex-col overflow-hidden">
          <DialogTitle>{preview?.attachment.name}</DialogTitle>
          <DialogDescription>
            {preview?.attachment.mime} · {preview && fileSizeLabel(preview.attachment.size)}
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            {preview && isImageAttachment(preview.attachment) ? (
              <ImageViewer
                className="h-[55dvh] min-h-48"
                alt={preview.attachment.name}
                src={`data:${preview.attachment.mime};base64,${preview.data}`}
              />
            ) : preview && /^(audio|video)\//.test(preview.attachment.mime) ? (
              visible && <AttachmentMedia key={preview.attachment.id} {...preview} />
            ) : (
              preview &&
              (text?.markdown ? (
                <div>
                  <MessageResponse>{text.text}</MessageResponse>
                </div>
              ) : (
                <pre className="whitespace-pre-wrap text-xs">
                  {preview.documentPreview ??
                    text?.text ??
                    'Download this file to inspect its contents.'}
                </pre>
              ))
            )}
            {preview && !remove && isImageAttachment(preview.attachment) && (
              <EditChatImage
                source={{ taskId, attachmentId: preview.attachment.id }}
                label={preview.attachment.name}
                onEdit={() => setPreview(null)}
              />
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                if (!preview) return
                const url = URL.createObjectURL(
                  new Blob([Uint8Array.from(atob(preview.data), (c) => c.charCodeAt(0))], {
                    type: 'application/octet-stream',
                  }),
                )
                const link = document.createElement('a')
                link.href = url
                link.download = preview.attachment.name
                link.click()
                setTimeout(() => URL.revokeObjectURL(url), 1000)
              }}
            >
              Download file
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
function AttachmentMedia({ attachment, data }: { attachment: Attachment; data: string }) {
  const ref = useRef<HTMLMediaElement>(null)
  const [status, setStatus] = useApplicationState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    const media = ref.current
    const stop = () => media?.pause()
    const onVisibility = () => {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', stop)
    return () => {
      stop()
      media?.removeAttribute('src')
      media?.load()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', stop)
    }
  }, [])
  const props = {
    controls: true,
    preload: 'metadata' as const,
    src: `data:${attachment.mime};base64,${data}`,
    'aria-label': `Play ${attachment.name}`,
    onLoadedMetadata: () => setStatus('ready'),
    onError: () => setStatus('error'),
    className: 'max-h-[60dvh] w-full',
  }
  return (
    <div>
      {attachment.mime.startsWith('video/') ? (
        <video
          ref={(element) => {
            ref.current = element
          }}
          {...props}
        />
      ) : (
        <audio
          ref={(element) => {
            ref.current = element
          }}
          {...props}
        />
      )}
      {status === 'loading' && <p role="status">Loading media…</p>}
      {status === 'error' && (
        <p role="alert">Unable to play this file. Download it to open elsewhere.</p>
      )}
    </div>
  )
}

function AttachmentThumbnail({
  taskId,
  file,
  compact,
  onDimensions,
}: {
  taskId: string
  file: Attachment
  compact: boolean
  onDimensions?: (width: number, height: number) => void
}) {
  const { request, connected, connection } = useSelectedWorkspace(
    selectAttachmentThumbnailWorkspace,
  )
  const identity = JSON.stringify([
    taskId,
    file.id,
    file.mime,
    connection?.runtimeId,
    connection?.address,
    connection?.token,
  ])
  const [visible, setVisible] = useApplicationState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!ref.current) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        setVisible(true)
      }
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  const { uri: src, error: failed } = useImageRead({
    identity,
    connected,
    enabled: visible,
    load: async () =>
      (
        await request(
          '/api/tasks/images/read',
          { taskId, attachmentId: file.id, maxSize: 128 },
          taskImageReadSchema,
        )
      ).uri,
  })
  return (
    <span
      ref={ref}
      className={
        compact
          ? 'flex size-full items-center justify-center overflow-hidden bg-muted text-muted-foreground'
          : 'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-inset text-ink-secondary'
      }
    >
      {src ? (
        <img
          src={src}
          alt={file.name}
          className="size-full object-cover"
          onLoad={(event) =>
            onDimensions?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
          }
        />
      ) : (
        <FileImage
          className={compact ? 'size-5' : 'size-4'}
          aria-label={failed ? 'Preview unavailable' : 'Loading image preview'}
        />
      )}
    </span>
  )
}
