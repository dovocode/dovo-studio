import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { memo, useContext, useEffect, useRef, useState } from 'react'
import {
  artifactFile,
  artifactDownloadResponseSchema,
  artifactBundleSource,
  artifactCommentsListResponseSchema,
  artifactLabel,
  artifactPdfResponseSchema,
  artifactExportPreviewResponseSchema,
  artifactPngResponseSchema,
  type ArtifactPdfOptions,
  artifactHtmlResponseSchema,
  artifactMhtmlResponseSchema,
  artifactSourceMarkdown,
  artifactListSchema,
  artifactLinkLabel,
  artifactPreviewHtml,
  artifactResponseSchema,
  artifactVersionsSchema,
  artifactWriteResponseSchema,
  buildQuoteAnchorFromRange,
  diffArtifactRevisions,
  extractArtifactCanonicalText,
  type Artifact,
  type ArtifactCommentAnchor,
  type ArtifactCommentThread,
  type ArtifactMetadata,
  type ArtifactReference,
  type ArtifactLink,
} from '@dovo/protocol'
import { sameWorkspaceFields, useWorkspaceSelector, type useWorkspace } from '@dovo/studio-core'
import { useDownloadNotice } from './use-download-notice'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  EmptyState,
  IconButton,
  MessageResponse,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  cn,
} from '@dovo/studio-ui'

const LATEST_ARTIFACT_VERSION = '__latest__'
import {
  ArrowUpRight,
  ChevronDown,
  Check,
  CodeXml,
  Copy,
  Download,
  FileDown,
  Eye,
  Layers,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Pencil,
  RotateCw,
  Save,
  X,
} from 'lucide-react'
import { ArtifactCommentsPanel, type ArtifactCommentsSummary } from './artifact-comments'
import { ArtifactExportEditor } from './artifact-export-editor'
import { ArtifactExportOptions } from './artifact-export-options'
import { ArtifactIcon, artifactFormatTileClass } from './artifact-presentation'
import { InlineArtifact } from './inline-artifact'
import { useArtifactPreviewTheme } from './preview-theme'
import { ArtifactOpenContext } from './artifact-open-context'
import { ArtifactSharing } from './artifact-sharing'
import {
  ArtifactSignalConfirmationBanner,
  useArtifactSignalBridge,
} from './artifact-signals-bridge'
import { PromoteToBriefDialog } from '../briefs/promote-to-brief-dialog'

type WorkspaceValue = ReturnType<typeof useWorkspace>

const selectArtifactCardState = (value: WorkspaceValue) => ({
  activeRuntimeId: value.activeRuntimeId,
  artifactsEnabled: Boolean(value.snapshot?.artifactsEnabled),
})
const selectArtifactsEnabled = (value: WorkspaceValue) => Boolean(value.snapshot?.artifactsEnabled)
const selectArtifactBrowserTransport = (value: WorkspaceValue) => ({
  request: value.request,
  connected: value.connected,
  briefsSupported: value.snapshot?.briefsSupported === true,
  artifactCommentsSupported: value.snapshot?.artifactCommentsSupported === true,
  tasks: value.workspace?.tasks,
})

export const ArtifactCard = memo(function ArtifactCard({
  reference,
}: {
  reference: ArtifactReference
}) {
  const { activeRuntimeId, artifactsEnabled } = useWorkspaceSelector(
    selectArtifactCardState,
    sameWorkspaceFields,
  )
  const openInThread = useContext(ArtifactOpenContext)
  const [open, setOpen] = useState(false)
  if (!artifactsEnabled) return null
  return (
    <>
      <InlineArtifact
        key={`${activeRuntimeId}:${reference.taskId}:${reference.id}:${reference.revision}`}
        reference={reference}
        onOpen={() => (openInThread ? openInThread(reference) : setOpen(true))}
      />
      {open && (
        <ArtifactBrowser
          key={`${activeRuntimeId}:${reference.taskId}`}
          taskId={reference.taskId}
          initialId={reference.id}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
})

export function ThreadArtifacts({
  taskId,
  initialId,
  onClose,
}: {
  taskId: string
  initialId?: string
  onClose?: () => void
}) {
  const artifactsEnabled = useWorkspaceSelector(selectArtifactsEnabled)
  if (!artifactsEnabled) return null
  return <ArtifactBrowser taskId={taskId} initialId={initialId} onClose={onClose} embedded />
}

export function ArtifactBrowser({
  taskId,
  artifactId,
  initialId = '',
  embedded = false,
  onClose,
}: {
  taskId: string
  artifactId?: string
  initialId?: string
} & ({ embedded: true; onClose?: () => void } | { embedded?: false; onClose: () => void })) {
  const uiText = useInterfaceText()

  const { request, connected, briefsSupported, artifactCommentsSupported, tasks } =
    useWorkspaceSelector(selectArtifactBrowserTransport, sameWorkspaceFields)
  const [promoteBriefOpen, setPromoteBriefOpen] = useState(false)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [commentSummary, setCommentSummary] = useState<ArtifactCommentsSummary>({
    openCount: 0,
    resolvedCount: 0,
    orphanedCount: 0,
  })
  const [selectedAnchor, setSelectedAnchor] = useState<ArtifactCommentAnchor>()
  const ownerTask = tasks?.find((entry) => entry.id === taskId)
  const previewTheme = useArtifactPreviewTheme()
  const [items, setItems] = useState<ArtifactMetadata[]>()
  const [links, setLinks] = useState<ArtifactLink[]>([])
  const [pickedId, setId] = useState(initialId)
  const id = artifactId ?? pickedId
  const link = links.find((item) => item.url === id)
  const metadata = items?.find((item) => item.id === id)
  const [revision, setRevision] = useState<number>()
  const [versions, setVersions] = useState<ArtifactMetadata[]>([])
  const [compareRevision, setCompareRevision] = useState<number | null>(null)
  const [compareSource, setCompareSource] = useState<string | null>(null)
  const [compareLoading, setCompareLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const selection = JSON.stringify([taskId, id, revision, reload])
  const [loaded, setLoaded] = useState<{ selection: string; artifact: Artifact }>()
  const artifact = loaded?.selection === selection ? loaded.artifact : undefined
  const [fileSelection, setFileSelection] = useState<{ id: string; path: string }>()
  const selectedFile =
    artifact?.files?.find((file) => fileSelection?.id === id && file.path === fileSelection.path) ??
    artifact?.files?.find((file) => file.path === artifact.entrypoint) ??
    artifact?.files?.[0]
  const sourceArtifact = artifact
    ? artifactBundleSource(artifact, selectedFile?.path ?? '')
    : undefined
  const [listError, setListError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [versionsError, setVersionsError] = useState('')
  const [actionError, setActionError] = useState('')
  const announceDownload = useDownloadNotice()
  const [refreshing, setRefreshing] = useState(false)
  const error = listError || previewError || actionError
  const unavailable = !!(artifactId && items && !metadata && !listError)
  const [viewMode, setViewMode] = useState<'preview' | 'source' | 'edit'>('preview')
  const source = viewMode === 'source'
  const editingDirect = viewMode === 'edit'
  const [directEditDraft, setDirectEditDraft] = useState('')
  const [directEditSaving, setDirectEditSaving] = useState(false)
  const [directEditSavedNote, setDirectEditSavedNote] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const [exporting, setExporting] = useState<'pdf' | 'png' | 'html' | 'mhtml'>()
  const [exportOptions, setExportOptions] = useState(false)
  const [exportDraft, setExportDraft] = useState<{ key: string; content: string }>()
  const [editingExport, setEditingExport] = useState<{ key: string; content: string }>()
  const [preparingEditor, setPreparingEditor] = useState(false)
  const editorRequest = useRef(false)
  const exportKey = JSON.stringify([taskId, id, artifact?.revision])
  const draftHtml = exportDraft?.key === exportKey ? exportDraft.content : undefined
  const [downloading, setDownloading] = useState(false)
  const exportingRequest = useRef(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const signalBridge = useArtifactSignalBridge(taskId, iframeRef)
  useEffect(() => {
    setSelectedAnchor(undefined)
  }, [id, artifact?.revision])
  useEffect(() => {
    if (!artifactCommentsSupported || !artifact || !connected) {
      setCommentSummary({ openCount: 0, resolvedCount: 0, orphanedCount: 0 })
      return
    }
    let disposed = false
    void request(
      '/api/artifacts/comments/list',
      { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision, status: 'all' },
      artifactCommentsListResponseSchema,
    )
      .then((res) => {
        if (!disposed) {
          setCommentSummary({
            openCount: res.openCount,
            resolvedCount: res.resolvedCount,
            orphanedCount: res.orphanedCount,
          })
        }
      })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [artifactCommentsSupported, artifact, connected, request])
  useEffect(() => {
    if (!artifactCommentsSupported) return
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return
      const payload = event.data
      if (!payload || typeof payload !== 'object' || payload.type !== 'dovo:artifact-selection')
        return
      const exact = typeof payload.exact === 'string' ? payload.exact.slice(0, 1000) : ''
      if (!exact.trim()) {
        setSelectedAnchor(undefined)
        return
      }
      const prefix =
        typeof payload.prefix === 'string' && payload.prefix
          ? payload.prefix.slice(0, 64)
          : undefined
      const suffix =
        typeof payload.suffix === 'string' && payload.suffix
          ? payload.suffix.slice(0, 64)
          : undefined
      const section =
        typeof payload.section === 'string' && payload.section.trim()
          ? payload.section.trim().slice(0, 128)
          : undefined
      setSelectedAnchor({
        exact,
        ...(prefix ? { prefix } : {}),
        ...(suffix ? { suffix } : {}),
        ...(section ? { section } : {}),
      })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [artifactCommentsSupported])
  const captureTextSelection = () => {
    if (!artifactCommentsSupported || !artifact) return
    const selectionText = window.getSelection()?.toString() ?? ''
    if (!selectionText.trim()) return
    const exact = selectionText.replace(/\r\n?/g, '\n').normalize('NFC').slice(0, 1000)
    const canonical = extractArtifactCanonicalText(artifact)
    const idx = canonical.text.indexOf(exact)
    if (idx >= 0) {
      const built = buildQuoteAnchorFromRange(canonical, idx, idx + exact.length)
      if (built) {
        setSelectedAnchor(built)
        return
      }
    }
    setSelectedAnchor({ exact })
  }
  const locateCommentAnchor = (thread: ArtifactCommentThread) => {
    if (thread.anchorState.status !== 'anchored') return
    const exact = thread.anchorState.matchedText ?? thread.anchor.exact
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        {
          type: 'dovo:artifact-highlight',
          exact,
          prefix: thread.anchor.prefix,
          suffix: thread.anchor.suffix,
          section: thread.anchorState.section ?? thread.anchor.section,
        },
        '*',
      )
    }
  }
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  useEffect(() => {
    let disposed = false
    setListError('')
    if (!connected) {
      setListError('Reconnect the computer to load artifacts.')
      setRefreshing(false)
      return
    }
    setRefreshing(true)
    void request('/api/artifacts/list', { taskId }, artifactListSchema)
      .then(({ artifacts, links = [] }) => {
        if (disposed) return
        setItems(artifacts)
        setLinks(links)
        if (!artifactId)
          setId((previous) =>
            artifacts.some((item) => item.id === previous) ||
            links.some((item) => item.url === previous)
              ? previous
              : artifacts[0]?.id || links[0]?.url || '',
          )
      })
      .catch((cause: unknown) => {
        if (!disposed) setListError(String(cause))
      })
      .finally(() => {
        if (!disposed) setRefreshing(false)
      })
    return () => {
      disposed = true
    }
  }, [request, taskId, artifactId, connected, reload])
  useEffect(() => {
    let disposed = false
    setVersions([])
    setPreviewError('')
    setActionError('')
    setCopied(false)
    if (!id || !metadata || !connected) return
    setVersionsError('')
    void request('/api/artifacts/read', { taskId, id, revision }, artifactResponseSchema)
      .then((result) => {
        if (!disposed) setLoaded({ selection, artifact: result.artifact })
      })
      .catch((cause: unknown) => {
        if (!disposed) setPreviewError(cause instanceof Error ? cause.message : String(cause))
      })
    void request('/api/artifacts/versions', { taskId, id }, artifactVersionsSchema)
      .then((history) => {
        if (!disposed) setVersions(history.versions)
      })
      .catch((cause: unknown) => {
        if (!disposed)
          setVersionsError(
            `Version history unavailable: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
      })
    return () => {
      disposed = true
    }
  }, [request, taskId, id, metadata?.revision, revision, connected, reload, selection])
  const download = async () => {
    if (!artifact || downloading) return
    setDownloading(true)
    setActionError('')
    announceDownload(artifact.title)
    try {
      const file = artifact.files
        ? await request(
            '/api/artifacts/download',
            { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision },
            artifactDownloadResponseSchema,
          )
        : {
            ...artifactFile(artifact),
            data:
              artifact.format === 'mdx' ? (artifact.source ?? artifact.content) : artifact.content,
          }
      const data = artifact.files
        ? Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0))
        : file.data
      const url = URL.createObjectURL(new Blob([data], { type: file.mime }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.name
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDownloading(false)
    }
  }
  const editExport = async () => {
    if (!artifact || !connected || editorRequest.current) return
    if (draftHtml !== undefined) {
      setEditingExport({ key: exportKey, content: draftHtml })
      return
    }
    editorRequest.current = true
    setPreparingEditor(true)
    setActionError('')
    try {
      const { content } = await request(
        '/api/artifacts/export-preview',
        { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision },
        artifactExportPreviewResponseSchema,
      )
      setEditingExport({ key: exportKey, content })
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      editorRequest.current = false
      setPreparingEditor(false)
    }
  }
  const exportFile = async (
    format: 'pdf' | 'png' | 'html' | 'mhtml',
    options?: ArtifactPdfOptions,
    width?: number,
  ) => {
    if (!artifact || !connected || exportingRequest.current) return
    exportingRequest.current = true
    setExporting(format)
    setActionError('')
    try {
      const input = { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision }
      const edited = draftHtml === undefined ? {} : { draftHtml }
      const result =
        format === 'pdf'
          ? await request(
              '/api/artifacts/pdf',
              { ...input, options, ...edited },
              artifactPdfResponseSchema,
            )
          : format === 'png'
            ? await request('/api/artifacts/png', { ...input, width }, artifactPngResponseSchema)
            : format === 'html'
              ? await request('/api/artifacts/html', input, artifactHtmlResponseSchema)
              : await request(
                  '/api/artifacts/mhtml',
                  { ...input, ...edited },
                  artifactMhtmlResponseSchema,
                )
      const bytes = Uint8Array.from(atob(result.data), (char) => char.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mime }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = result.name
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      exportingRequest.current = false
      setExporting(undefined)
    }
  }
  const copy = async () => {
    if (!sourceArtifact) return
    setActionError('')
    try {
      await copyTextToClipboard(sourceArtifact.content)
      setCopied(true)
    } catch (cause) {
      setActionError(String(cause))
    }
  }
  const canDirectEdit = Boolean(artifact && connected && !artifact.files)
  const originalDirectSource = artifact
    ? artifact.format === 'mdx'
      ? (artifact.source ?? artifact.content)
      : artifact.content
    : ''
  const openDirectEditor = () => {
    if (!artifact || artifact.files) return
    setDirectEditDraft(originalDirectSource)
    setDirectEditSavedNote('')
    setActionError('')
    setViewMode('edit')
  }
  const saveDirectEdit = async () => {
    if (!artifact || !connected || directEditSaving || artifact.files) return
    setDirectEditSaving(true)
    setActionError('')
    setDirectEditSavedNote('')
    try {
      const result = await request(
        '/api/artifacts/update',
        {
          taskId: artifact.taskId,
          id: artifact.id,
          title: artifact.title,
          format: artifact.format,
          content: directEditDraft,
          ...(artifact.language ? { language: artifact.language } : {}),
          expectedRevision: artifact.revision,
        },
        artifactWriteResponseSchema,
      )
      setRevision(undefined)
      setReload((value) => value + 1)
      setDirectEditSavedNote(`Saved v${result.artifact.revision}`)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDirectEditSaving(false)
    }
  }
  const title = link?.title ?? artifact?.title ?? metadata?.title ?? 'Artifacts'
  const previewControls = (
    <>
      <IconButton
        label="Refresh artifacts"
        className="size-7 shrink-0"
        disabled={!connected || refreshing}
        onClick={() => setReload((value) => value + 1)}
      >
        <RotateCw className={cn('size-3.5', refreshing && 'animate-spin')} />
      </IconButton>
      {embedded && !expanded && (
        <IconButton
          label="Expand artifact"
          className="size-7 shrink-0"
          onClick={() => setExpanded(true)}
        >
          <Maximize2 className="size-3.5" />
        </IconButton>
      )}
    </>
  )
  const content = (
    <>
      {(!embedded || expanded) && (
        <>
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <DialogDescription className="sr-only">
            Saved artifacts and links shared in this thread.
          </DialogDescription>
        </>
      )}
      {!artifactId && (
        <header
          className={cn(
            'flex shrink-0 items-center gap-2.5 border-b border-border-hairline px-3.5 py-2.5',
            embedded && !expanded && !onClose ? 'bg-transparent' : 'bg-surface-l2/60',
            embedded && !expanded && 'studio-thread-tools-header',
            (!embedded || expanded) && 'pr-14',
          )}
        >
          <span
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
              metadata
                ? artifactFormatTileClass(metadata.format)
                : 'border-border-hairline bg-surface-l3 text-ink-tertiary',
            )}
          >
            {metadata ? (
              <ArtifactIcon format={metadata.format} className="size-4" />
            ) : (
              <Layers aria-hidden="true" className="size-4" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <Select
              value={id}
              disabled={!items?.length && !links.length}
              onValueChange={(value) => {
                setId(value)
                setRevision(undefined)
                setViewMode('preview')
              }}
            >
              <SelectTrigger
                aria-label="Artifact"
                className="h-7 w-full min-w-0 rounded-[var(--radius-sm)] border-transparent bg-transparent px-2 text-control font-semibold text-ink-primary shadow-none hover:bg-control-hover dark:bg-transparent dark:hover:bg-control-hover"
              >
                <SelectValue placeholder="Thread artifacts" />
              </SelectTrigger>
              <SelectContent>
                {items?.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.title}
                  </SelectItem>
                ))}
                {links.map((item) => (
                  <SelectItem key={item.url} value={item.url}>
                    {item.title} · {artifactLinkLabel(item.provider)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-0.5 truncate px-1.5 text-micro text-ink-tertiary">
              {link
                ? artifactLinkLabel(link.provider)
                : metadata
                  ? artifactLabel(metadata)
                  : 'Saved in this thread'}
              {items &&
                ` · ${items.length + links.length} ${items.length + links.length === 1 ? 'artifact' : 'artifacts'}`}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {previewControls}
            {embedded && !expanded && onClose && (
              <IconButton label="Close artifacts" className="size-7 shrink-0" onClick={onClose}>
                <X className="size-3.5" />
              </IconButton>
            )}
          </div>
        </header>
      )}
      {!link && id && (
        <div
          className={cn(
            'flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/50 px-3.5 py-2',
            artifactId && expanded && 'pr-14',
          )}
        >
          <div
            className="inline-flex items-center rounded-[var(--radius-control)] border border-border-hairline bg-surface-l1/75 p-0.5"
            aria-label="Artifact view"
          >
            {(
              [
                { value: 'preview', label: 'Preview', icon: Eye, disabled: !artifact },
                { value: 'source', label: 'Source', icon: CodeXml, disabled: !artifact },
                { value: 'edit', label: 'Split edit', icon: Pencil, disabled: !canDirectEdit },
              ] as const
            ).map(({ value, label, icon: Icon, disabled }) => (
              <Button
                key={label}
                variant="ghost"
                size="sm"
                aria-pressed={viewMode === value}
                disabled={disabled}
                className={cn(
                  'h-[26px] gap-1.5 rounded-[calc(var(--radius-control)-2px)] border border-transparent px-2.5 text-xs font-medium motion-safe:transition-colors',
                  viewMode === value
                    ? 'border-border-hairline/70 bg-surface-l3 text-ink-primary shadow-2xs hover:bg-surface-l3'
                    : 'text-ink-tertiary hover:bg-transparent hover:text-ink-primary',
                )}
                onClick={() => {
                  if (value === 'edit') openDirectEditor()
                  else setViewMode(value)
                }}
              >
                <Icon className="size-3.5" />
                {label}
              </Button>
            ))}
          </div>
          <div className="flex min-w-0 items-center gap-1">
            <Select
              disabled={!versions.length}
              value={revision ? String(revision) : LATEST_ARTIFACT_VERSION}
              onValueChange={(value) =>
                setRevision(value === LATEST_ARTIFACT_VERSION ? undefined : Number(value))
              }
            >
              <SelectTrigger
                aria-label="Artifact version"
                className="h-7 min-w-0 max-w-36 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-secondary shadow-none hover:bg-control-hover hover:text-ink-primary"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={LATEST_ARTIFACT_VERSION}>Latest version</SelectItem>
                {versions.map((item) => (
                  <SelectItem key={item.revision} value={String(item.revision)}>
                    {uiText('Version')} {item.revision} ·{' '}
                    {new Date(item.updatedAt).toLocaleString()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {versions.length >= 2 && artifact && (
              <Button
                type="button"
                size="sm"
                variant={compareRevision !== null ? 'secondary' : 'outline'}
                className="h-7 px-2 text-xs"
                onClick={() => {
                  if (compareRevision !== null) {
                    setCompareRevision(null)
                    setCompareSource(null)
                    return
                  }
                  const previous =
                    versions.find((v) => v.revision < artifact.revision) ??
                    versions.find((v) => v.revision !== artifact.revision)
                  if (!previous) return
                  setCompareRevision(previous.revision)
                  setCompareLoading(true)
                  void request(
                    '/api/artifacts/read',
                    { taskId, id: artifact.id, revision: previous.revision },
                    artifactResponseSchema,
                  )
                    .then((res) => setCompareSource(res.artifact.content))
                    .catch(() => setCompareSource(null))
                    .finally(() => setCompareLoading(false))
                }}
              >
                {compareRevision !== null ? `Hide diff (v${compareRevision})` : 'Compare'}
              </Button>
            )}
            {artifact && artifactCommentsSupported && (
              <Button
                type="button"
                size="sm"
                variant={commentsOpen ? 'secondary' : 'outline'}
                aria-pressed={commentsOpen}
                className="h-7 gap-1.5 px-2 text-xs"
                onClick={() => setCommentsOpen((value) => !value)}
              >
                <MessageSquare className="size-3.5" />
                <span>Comments</span>
                {commentSummary.openCount > 0 && (
                  <span className="rounded-full bg-primary/15 px-1.5 text-micro font-semibold tabular-nums text-primary">
                    {commentSummary.openCount}
                  </span>
                )}
              </Button>
            )}
            {artifact && (
              <ArtifactSharing key={`${artifact.id}:${artifact.revision}`} artifact={artifact} />
            )}
            {artifact && briefsSupported && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => setPromoteBriefOpen(true)}
                >
                  Save to Brief
                </Button>
                <PromoteToBriefDialog
                  open={promoteBriefOpen}
                  onOpenChange={setPromoteBriefOpen}
                  repositoryId={ownerTask?.repositoryId}
                  defaultBriefId={ownerTask?.briefId}
                  defaultBriefTitle={ownerTask?.title}
                  mode={{
                    kind: 'prototype',
                    taskId,
                    artifactId: artifact.id,
                    artifactRevision: artifact.revision,
                    title: artifact.title,
                  }}
                />
              </>
            )}
            <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border-hairline" />
            <div className="flex shrink-0 items-center gap-0.5">
              <IconButton
                label={copied ? 'Copied source' : 'Copy source'}
                className={cn('size-7', copied && 'text-status-success')}
                onClick={() => void copy()}
                disabled={!artifact || selectedFile?.encoding === 'base64'}
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              </IconButton>
              <IconButton
                label="Export PDF or PNG"
                type="button"
                aria-pressed={exportOptions}
                className={cn('size-7', exportOptions && 'bg-surface-selection text-ink-primary')}
                onClick={() => setExportOptions((value) => !value)}
                disabled={!artifact || !connected || !!exporting}
              >
                {exporting === 'pdf' || exporting === 'png' ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <FileDown className="size-3.5" />
                )}
              </IconButton>
              <IconButton
                label={artifact?.files ? 'Download folder' : 'Download'}
                className="size-7"
                onClick={() => void download()}
                disabled={!artifact || downloading || (!!artifact.files && !connected)}
              >
                <Download className="size-3.5" />
              </IconButton>
            </div>
            {artifactId && (
              <>
                <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border-hairline" />
                <div className="flex shrink-0 items-center gap-0.5">{previewControls}</div>
              </>
            )}
          </div>
        </div>
      )}
      {compareRevision !== null && artifact && (
        <div className="max-h-[min(18rem,35dvh)] shrink-0 overflow-auto overscroll-contain border-b border-border-hairline bg-surface-l1 p-3 font-mono text-micro">
          {compareLoading ? (
            <p className="text-muted-foreground">Loading v{compareRevision} for comparison…</p>
          ) : compareSource === null ? (
            <p className="text-destructive">Could not load v{compareRevision}.</p>
          ) : (
            (() => {
              const diff = diffArtifactRevisions(compareSource, artifact.content)
              return (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      v{compareRevision} → v{artifact.revision}
                    </span>
                    <span>
                      +{diff.added} / -{diff.removed}
                      {diff.truncated ? ' (truncated)' : ''}
                    </span>
                  </div>
                  {diff.lines.map((entry, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        'whitespace-pre-wrap break-all px-1.5',
                        entry.kind === 'add' && 'bg-status-success/10 text-status-success',
                        entry.kind === 'remove' && 'bg-destructive/10 text-destructive',
                      )}
                    >
                      {entry.kind === 'add' ? '+' : entry.kind === 'remove' ? '-' : ' '}{' '}
                      {entry.line}
                    </div>
                  ))}
                </div>
              )
            })()
          )}
        </div>
      )}
      {artifact?.files && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border-hairline bg-surface-l2/30 px-3.5 py-1.5 text-xs">
          <span className="shrink-0 text-micro font-medium text-ink-tertiary">
            {uiText('Files')}
          </span>
          <Select
            value={selectedFile?.path ?? ''}
            onValueChange={(value) => {
              setFileSelection({ id, path: value })
              setViewMode('source')
              setCopied(false)
            }}
          >
            <SelectTrigger
              aria-label="Artifact file"
              className="h-7 min-w-0 flex-1 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 font-mono text-xs text-ink-primary"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {artifact.files.map((file) => (
                <SelectItem key={file.path} value={file.path}>
                  {file.path}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="shrink-0 rounded-full border border-border-hairline bg-surface-l3 px-2 py-0.5 text-micro tabular-nums text-ink-tertiary">
            {artifact.files.length} {artifact.files.length === 1 ? 'file' : 'files'}
          </span>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-primary hover:bg-control-hover"
                aria-label="Export folder"
                disabled={!connected || !!exporting}
                aria-busy={!!exporting}
              >
                {exporting && exporting !== 'pdf' ? (
                  <>
                    <LoaderCircle className="size-3 animate-spin" />
                    Exporting…
                  </>
                ) : (
                  <>
                    Export <ChevronDown className="size-3" />
                  </>
                )}
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-60 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
            >
              <DropdownMenu.Item
                className="cursor-pointer rounded-[var(--radius-sm)] px-2.5 py-2 text-xs outline-none focus:bg-control-hover"
                onSelect={() => void exportFile('html')}
              >
                <span className="block font-medium text-ink-primary">Interactive HTML</span>
                <span className="mt-0.5 block text-micro text-ink-tertiary">
                  One file with working controls
                </span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="cursor-pointer rounded-[var(--radius-sm)] px-2.5 py-2 text-xs font-medium text-ink-primary outline-none focus:bg-control-hover"
                disabled={preparingEditor}
                onSelect={() => void editExport()}
              >
                Edit before export…
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="cursor-pointer rounded-[var(--radius-sm)] px-2.5 py-2 text-xs outline-none focus:bg-control-hover"
                onSelect={() => void exportFile('mhtml')}
              >
                <span className="block font-medium text-ink-primary">MHTML snapshot</span>
                <span className="mt-0.5 block text-micro text-ink-tertiary">
                  Offline page archive without interaction
                </span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      )}
      {artifact && !link && (exportOptions || draftHtml !== undefined) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-hairline bg-surface-l2/40 px-3.5 py-2 text-xs">
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 text-xs hover:bg-control-hover"
            disabled={!connected || !!exporting || preparingEditor}
            onClick={() => void editExport()}
          >
            {preparingEditor ? 'Preparing editor…' : 'Edit before export'}
          </Button>
          <span
            className={cn(
              'text-xs',
              draftHtml !== undefined
                ? 'rounded-full border border-status-warning/25 bg-status-warning/10 px-2 py-0.5 text-micro font-medium text-status-warning'
                : 'text-ink-tertiary',
            )}
          >
            {draftHtml !== undefined
              ? 'Edited copy · PDF / MHTML only'
              : 'Temporary edits for PDF / MHTML'}
          </span>
          {draftHtml !== undefined && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-ink-secondary hover:text-ink-primary"
              disabled={!!exporting}
              onClick={() => setExportDraft(undefined)}
            >
              Reset edits
            </Button>
          )}
        </div>
      )}
      {editingExport && (
        <ArtifactExportEditor
          content={editingExport.content}
          onAction={(edit) => {
            if (edit.action === 'apply')
              setExportDraft({ key: editingExport.key, content: edit.content })
            setEditingExport(undefined)
          }}
        />
      )}
      {exportOptions && !link && (
        <ArtifactExportOptions
          busy={!!exporting}
          disabled={!artifact || !connected}
          onPdf={(options) => void exportFile('pdf', options)}
          onPng={(width) => void exportFile('png', undefined, width)}
          onClose={() => setExportOptions(false)}
        />
      )}
      {versionsError && (
        <p
          role="alert"
          className="border-b border-border-hairline bg-surface-l2/40 px-4 py-2 text-xs text-ink-secondary"
        >
          {versionsError}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="shrink-0 border-b border-status-error/20 bg-status-error/[0.06] px-4 py-2.5 text-xs text-status-error"
        >
          {error}
        </p>
      )}
      {artifact && artifactCommentsSupported && selectedAnchor && !commentsOpen && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-primary/25 bg-primary/[0.06] px-3.5 py-1.5 text-xs">
          <span className="min-w-0 truncate text-ink-primary">
            Selected quote: <span className="font-mono">“{selectedAnchor.exact}”</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-6 px-2 text-micro"
              onClick={() => setCommentsOpen(true)}
            >
              Add comment
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-micro"
              onClick={() => setSelectedAnchor(undefined)}
            >
              Clear
            </Button>
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <div className="min-h-0 flex-1 overflow-auto bg-surface-l1/60">
          {!error && !items && (
            <div
              role="status"
              className="flex h-full items-center justify-center gap-2 text-sm text-ink-secondary"
            >
              <LoaderCircle className="size-4 animate-spin" />
              Loading artifacts…
            </div>
          )}
          {unavailable && (
            <div className="flex h-full items-center justify-center p-6">
              <div className="w-full max-w-md rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-6 shadow-xs">
                <EmptyState
                  icon={<Layers />}
                  title="Artifact unavailable"
                  description="It may have been deleted from its source thread."
                />
              </div>
            </div>
          )}
          {!artifactId && items?.length === 0 && links.length === 0 && !listError && (
            <div className="flex h-full items-center justify-center p-6">
              <div className="w-full max-w-md rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-6 shadow-xs">
                <EmptyState
                  icon={<Layers />}
                  title="No artifacts yet"
                  description="Ask your agent to create a document, an interactive preview or a graphic. Artifacts and shared links will appear here."
                />
              </div>
            </div>
          )}
          {id && !link && !artifact && !error && items && !unavailable && (
            <div
              role="status"
              className="flex h-full items-center justify-center gap-2 text-sm text-ink-secondary"
            >
              <LoaderCircle className="size-4 animate-spin" />
              Loading preview…
            </div>
          )}
          {link && (
            <div className="flex h-full items-center justify-center p-6">
              <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-7 text-center shadow-xs">
                <span className="flex size-12 items-center justify-center rounded-[var(--radius-card)] bg-status-info/10 text-status-info">
                  <ArrowUpRight className="size-5" />
                </span>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-ink-primary">{link.title}</h2>
                  <p className="text-xs font-medium text-ink-tertiary">
                    {artifactLinkLabel(link.provider)}
                  </p>
                </div>
                <p className="w-full break-all rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-3 py-2 font-mono text-micro text-ink-secondary">
                  {link.url}
                </p>
                <Button asChild size="sm" className="gap-1.5">
                  <a href={link.url} target="_blank" rel="noreferrer">
                    {uiText('Open')} {artifactLinkLabel(link.provider)}
                    <ArrowUpRight className="size-3.5" />
                  </a>
                </Button>
              </div>
            </div>
          )}
          {artifact && editingDirect && !artifact.files && (
            <div className="flex h-full min-h-0 flex-col">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 text-ink-secondary">
                  <span className="font-medium text-ink-primary">
                    Direct source edit · v{artifact.revision}
                  </span>
                  {directEditDraft !== originalDirectSource && (
                    <span className="rounded-full border border-status-warning/30 bg-status-warning/10 px-2 py-0.5 text-micro font-medium text-status-warning">
                      Unsaved changes
                    </span>
                  )}
                  {directEditSavedNote && (
                    <span className="rounded-full border border-status-success/30 bg-status-success/10 px-2 py-0.5 text-micro font-medium text-status-success">
                      {directEditSavedNote}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={directEditSaving}
                    onClick={() => {
                      setDirectEditDraft(originalDirectSource)
                      setViewMode('preview')
                    }}
                  >
                    Discard
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    disabled={
                      !connected || directEditSaving || directEditDraft === originalDirectSource
                    }
                    onClick={() => void saveDirectEdit()}
                  >
                    {directEditSaving ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    Save new version
                  </Button>
                </div>
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border-hairline lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                <div className="flex min-h-0 flex-col bg-surface-l1 p-3">
                  <label
                    htmlFor="artifact-direct-source-editor"
                    className="mb-1.5 text-micro font-medium text-ink-tertiary"
                  >
                    Source ({artifact.format})
                  </label>
                  <Textarea
                    id="artifact-direct-source-editor"
                    aria-label="Edit artifact source"
                    value={directEditDraft}
                    onChange={(event) => {
                      setDirectEditDraft(event.target.value)
                      setDirectEditSavedNote('')
                    }}
                    className="min-h-64 flex-1 resize-none font-mono text-xs leading-6"
                    spellCheck={false}
                  />
                </div>
                <div className="min-h-0 overflow-auto bg-surface-l1/60">
                  {artifact.format === 'markdown' ? (
                    <div className="p-4 sm:p-6">
                      <article className="mx-auto max-w-3xl rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-5 py-6 shadow-xs">
                        <MessageResponse>{directEditDraft}</MessageResponse>
                      </article>
                    </div>
                  ) : artifact.format === 'html' || artifact.format === 'svg' ? (
                    <iframe
                      title={`${artifact.title} live preview`}
                      className="h-full min-h-80 w-full border-0 bg-background"
                      sandbox="allow-scripts allow-downloads"
                      referrerPolicy="no-referrer"
                      srcDoc={artifactPreviewHtml(directEditDraft, previewTheme)}
                    />
                  ) : (
                    <div className="p-4 font-mono text-xs leading-6">
                      <MessageResponse>
                        {artifactSourceMarkdown({
                          content: directEditDraft,
                          format: artifact.format,
                          language: artifact.language,
                        })}
                      </MessageResponse>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
          {artifact && !editingDirect && (
            <>
              <div hidden={source || artifact.format === 'code'} className="h-full">
                {artifact.format === 'markdown' ? (
                  <div
                    className="flex min-h-full flex-col px-3 py-4 sm:px-6 sm:py-6"
                    onMouseUp={captureTextSelection}
                    onKeyUp={captureTextSelection}
                  >
                    <article className="mx-auto flex w-full max-w-3xl flex-1 flex-col rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-7 shadow-xs sm:px-10 sm:py-9">
                      <MessageResponse>{artifact.content}</MessageResponse>
                    </article>
                  </div>
                ) : artifact.format !== 'code' ? (
                  <iframe
                    ref={iframeRef}
                    key={`${id}:${artifact.revision}`}
                    title={artifact.title}
                    className="h-full min-h-80 w-full border-0 bg-background"
                    sandbox="allow-scripts allow-downloads"
                    referrerPolicy="no-referrer"
                    srcDoc={artifactPreviewHtml(artifact.content, previewTheme, undefined, {
                      comments: artifactCommentsSupported,
                    })}
                    onLoad={signalBridge.onIframeLoad}
                  />
                ) : null}
              </div>
              {(source || artifact.format === 'code') && sourceArtifact && (
                <div
                  className="min-h-full px-3 py-4 sm:px-6 sm:py-6"
                  onMouseUp={captureTextSelection}
                  onKeyUp={captureTextSelection}
                >
                  <div className="mx-auto w-full max-w-4xl">
                    <div className="mb-2 flex items-center justify-between gap-2 px-1 text-xs text-ink-tertiary">
                      <span className="truncate font-mono font-medium text-ink-secondary">
                        {selectedFile?.path ??
                          (artifact.files ? artifact.entrypoint : artifactFile(artifact).name)}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {sourceArtifact.content.split('\n').length}{' '}
                        {sourceArtifact.content.split('\n').length === 1 ? 'line' : 'lines'}
                      </span>
                    </div>
                    {sourceArtifact.content.length <= 1024 * 1024 ? (
                      <div className="font-mono text-xs leading-6">
                        <MessageResponse>{artifactSourceMarkdown(sourceArtifact)}</MessageResponse>
                      </div>
                    ) : (
                      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-4 font-mono text-xs leading-6 sm:p-5">
                        <code>{sourceArtifact.content}</code>
                      </pre>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {artifact && artifactCommentsSupported && commentsOpen && (
          <ArtifactCommentsPanel
            artifact={artifact}
            request={request}
            connected={connected}
            selectedAnchor={selectedAnchor}
            onClearSelectedAnchor={() => setSelectedAnchor(undefined)}
            onLocateAnchor={locateCommentAnchor}
            onSummaryChange={setCommentSummary}
            onClose={() => setCommentsOpen(false)}
          />
        )}
      </div>
      <ArtifactSignalConfirmationBanner
        pendingAction={signalBridge.pendingAction}
        confirmBusy={signalBridge.confirmBusy}
        onConfirm={signalBridge.confirmPendingAction}
        onCancel={signalBridge.cancelPendingAction}
      />
      {artifact && (
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border-hairline bg-surface-l2/60 px-4 py-1.5 text-micro text-ink-tertiary">
          <span className="flex min-w-0 items-center gap-1.5">
            {artifact.format && (
              <ArtifactIcon format={artifact.format} className="size-3.5 shrink-0" />
            )}
            <span className="truncate font-medium text-ink-secondary">
              {artifact.language || artifactLabel(artifact)}
            </span>
            {artifact.revision !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 tabular-nums">
                  {uiText('Version')} {artifact.revision}
                </span>
              </>
            )}
            {revision === undefined && (
              <span className="shrink-0 rounded-full border border-border-focus/30 bg-surface-selection px-1.5 py-px text-micro font-medium leading-none text-ink-primary">
                Latest
              </span>
            )}
          </span>
          {artifact.updatedAt && (
            <time className="shrink-0 tabular-nums" dateTime={artifact.updatedAt}>
              {new Date(artifact.updatedAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })}
            </time>
          )}
        </footer>
      )}
    </>
  )
  if (embedded && !expanded)
    return (
      <section
        aria-label="Thread artifacts"
        className="flex h-full min-h-0 flex-col overflow-hidden"
      >
        {content}
      </section>
    )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          if (embedded) setExpanded(false)
          else onClose?.()
        }
      }}
    >
      <DialogContent className="flex h-[88dvh] w-[min(1120px,96vw)] max-w-none flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-hairline bg-surface-l2 p-0 shadow-[var(--skin-shadow-elevation-3)]">
        {content}
      </DialogContent>
    </Dialog>
  )
}
