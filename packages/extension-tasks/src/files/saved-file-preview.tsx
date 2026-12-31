import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { CheckpointDiff, HighlightedCodeExcerpt } from './saved-file-diff'
import {
  EditableCsvViewer,
  InteractiveJupyterViewer,
  type CsvDraftState,
} from './rich-data-viewers'
import { HtmlArtifactSearchAndCommentBar } from '../chat/competitive-workspace-ui'
import type { HtmlArtifactAnnotation } from '@dovo/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Schema } from 'effect'

function hashScopeKey(input: string): string {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

/** Scope HTML artifact annotations to the active repository/task/checkout so unrelated projects with `index.html` never collide, while staying within the 200-char protocol limit. */
export function scopedHtmlArtifactId(scope: {
  repositoryId?: string
  taskId?: string
  checkoutId?: string
  path: string
}): string {
  const prefix = scope.repositoryId
    ? `repo:${scope.repositoryId}`
    : scope.taskId
      ? scope.checkoutId
        ? `task:${scope.taskId}:${scope.checkoutId}`
        : `task:${scope.taskId}`
      : ''
  const raw = prefix ? `${prefix}:${scope.path}` : scope.path
  if (raw.length <= 200) return raw
  const digest = hashScopeKey(raw)
  const suffix = scope.path.slice(-Math.min(scope.path.length, 120))
  return `scoped:${digest}:${suffix}`.slice(0, 200)
}
import {
  AUTO_HIGHLIGHT_DIFF_LIMIT,
  canAutoHighlightPreview,
  canCacheFilePreview,
  createMemoryFilePreviewCache,
  filePreviewLabel,
  filePreviewIdentity,
  filePreviewMaxSideSize,
  changedFileFingerprint,
  filePreviewSchema,
  fileSizeLabel,
  readSavedCheckpointPreview,
  savedCheckpointPreviewKey,
  type FilePreview,
  type ChangedFile,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'

const previewMemoryCache = createMemoryFilePreviewCache()

function selectSavedFilePreviewWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    activeRuntimeId: store.activeRuntimeId,
    connection: store.connection,
    connected: store.connected,
    readCache: store.readCache,
    fastPatchPreviewSupported: store.snapshot?.fastPatchPreviewSupported === true,
    richDataViewersSupported: store.snapshot?.richDataViewersSupported === true,
  }
}

export function SavedFilePreview({
  file,
  taskId,
  turnId,
  commitSha,
  checkoutId,
  working = false,
  sideThreadSnapshot,
  branchComparison,
  workspaceCheckout,
  renderCheckpointDiff,
  split,
}: {
  file: ChangedFile
  taskId?: string
  turnId?: string
  commitSha?: string
  checkoutId?: string
  branchComparison?: string
  workspaceCheckout?: { repositoryId: string; terminalId?: string }
  working?: boolean
  sideThreadSnapshot?: { before: string; after: string }
  renderCheckpointDiff?: (file: ChangedFile) => ReactNode
  split?: boolean
}) {
  const uiText = useInterfaceText()

  const {
    request,
    activeRuntimeId,
    connection,
    connected,
    readCache,
    fastPatchPreviewSupported: supportsFastPatch,
    richDataViewersSupported,
  } = useSelectedWorkspace(selectSavedFilePreviewWorkspace)
  const { repositoryId, terminalId } = workspaceCheckout ?? {}
  const [manualFullKey, setManualFullKey] = useState('')
  const [autoUpgradeKey, setAutoUpgradeKey] = useState('')
  const [compactKey, setCompactKey] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [addedToDraft, setAddedToDraft] = useState(false)
  const [richView, setRichView] = useState(false)
  const [csvDrafts, setCsvDrafts] = useState<Record<string, CsvDraftState>>({})
  const [htmlAnnotations, setHtmlAnnotations] = useState<HtmlArtifactAnnotation[]>([])
  const [selectedHtmlText, setSelectedHtmlText] = useState('')
  const isHtmlPreview = /\.html?$/i.test(file.path)
  const htmlArtifactId = useMemo(
    () =>
      scopedHtmlArtifactId({
        repositoryId,
        taskId,
        checkoutId,
        path: file.path,
      }),
    [repositoryId, taskId, checkoutId, file.path],
  )
  useEffect(() => {
    setAddedToDraft(false)
    setRichView(false)
    setSelectedHtmlText('')
  }, [file.path, taskId])
  useEffect(() => {
    if (!isHtmlPreview || !connected) return
    let active = true
    setHtmlAnnotations([])
    void request(
      '/api/artifacts/annotations',
      { action: 'list', artifactId: htmlArtifactId },
      Schema.Unknown,
    )
      .then((res) => {
        if (!active) return
        const list = (res as { annotations?: HtmlArtifactAnnotation[] })?.annotations
        if (Array.isArray(list)) setHtmlAnnotations(list)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [isHtmlPreview, connected, htmlArtifactId, request])

  const ownerKey = JSON.stringify([
    activeRuntimeId,
    connection?.address,
    connection?.token,
    taskId,
    turnId,
    commitSha,
    checkoutId,
    working,
    branchComparison,
    repositoryId,
    terminalId,
    sideThreadSnapshot?.before,
    sideThreadSnapshot?.after,
    file.path,
  ])
  const { path, before, after } = file
  const checkpointFingerprint = file.preview?.savedCheckpoint?.fingerprint
  const checkpointKey =
    checkpointFingerprint && taskId && turnId
      ? savedCheckpointPreviewKey(taskId, turnId, checkoutId, path, checkpointFingerprint)
      : undefined
  const metadataAutoEligible = canAutoHighlightPreview(file.preview)
  const forcedCompact = compactKey === ownerKey
  const manualFull = manualFullKey === ownerKey
  const autoUpgradedPatch = supportsFastPatch && autoUpgradeKey === ownerKey
  const autoPatchOnly =
    !forcedCompact &&
    !manualFull &&
    !checkpointKey &&
    supportsFastPatch &&
    (metadataAutoEligible || autoUpgradedPatch)
  const full = manualFull
  const patchOnly = autoPatchOnly

  // Review progress can recreate equal file objects after a request flushes workspace edits.
  // Track saved content, not those object identities, so the read can settle.
  const contentKey = useMemo(
    () => changedFileFingerprint({ path, before, after, viewed: false }),
    [path, before, after],
  )
  const scope = JSON.stringify([
    ownerKey,
    contentKey,
    filePreviewIdentity(file.preview),
    file.workingRevision,
  ])
  const cacheableInMemory = !checkpointKey && (!working || Boolean(file.workingRevision))
  const memoryCacheKey = JSON.stringify([scope, full, patchOnly])
  const cachedMemoryPreview = useMemo(
    () => (cacheableInMemory && attempt === 0 ? previewMemoryCache.get(memoryCacheKey) : undefined),
    [cacheableInMemory, memoryCacheKey, attempt],
  )
  const key = JSON.stringify([scope, full, patchOnly, attempt])
  const [result, setResult] = useState<{
    key: string
    cache: typeof readCache
    preview: FilePreview | null
    error: string
  } | null>(null)
  const [compact, setCompact] = useState<{ scope: string; preview: FilePreview } | null>(null)
  const current =
    result?.key === key && (!checkpointKey || result.cache === readCache)
      ? result
      : cachedMemoryPreview
        ? { key, cache: readCache, preview: cachedMemoryPreview, error: '' }
        : null
  const preview =
    current?.preview ?? ((full || patchOnly) && compact?.scope === scope ? compact.preview : null)
  const completeText =
    preview &&
    [preview.before, preview.after].every(
      (side) => !side || (side.kind === 'text' && !side.truncated),
    )
  const hasFullText = Boolean(
    completeText &&
    (!preview.before || preview.before.text !== undefined) &&
    (!preview.after || preview.after.text !== undefined),
  )
  const hasPatchDiff = Boolean(completeText && preview.patch !== undefined)

  const diff = useMemo<ChangedFile | null>(
    () =>
      completeText
        ? {
            path: file.path,
            before: preview.before?.text ?? '',
            after: preview.after?.text ?? '',
            viewed: false,
          }
        : null,
    [completeText, preview, file.path],
  )
  const error = current?.error ?? ''

  const buildRequest = useCallback(
    (mode: { full: boolean; patchOnly: boolean }) => {
      let endpoint = '/api/tasks/file/preview'
      let input: object = {
        id: taskId,
        path,
        turnId,
        checkoutId,
        working,
        branchComparison,
        full: mode.full,
        ...(mode.patchOnly ? { patchOnly: true } : {}),
        checkpointFingerprint: checkpointKey ? checkpointFingerprint : undefined,
      }
      if (terminalId) {
        endpoint = '/api/terminals/workspace/changes'
        input = {
          id: terminalId,
          path,
          full: mode.full,
          ...(mode.patchOnly ? { patchOnly: true } : {}),
        }
      } else if (repositoryId) {
        endpoint = '/api/scm/file-preview'
        input = {
          repositoryId,
          path,
          full: mode.full,
          ...(mode.patchOnly ? { patchOnly: true } : {}),
          comparison: 'working',
        }
      } else if (sideThreadSnapshot) {
        endpoint = '/api/tasks/side-thread/file-preview'
        input = {
          id: taskId,
          path,
          ...sideThreadSnapshot,
          full: mode.full,
          ...(mode.patchOnly ? { patchOnly: true } : {}),
        }
      } else if (commitSha) {
        endpoint = '/api/tasks/commits/file-preview'
        input = {
          id: taskId,
          path,
          checkoutId,
          full: mode.full,
          ...(mode.patchOnly ? { patchOnly: true } : {}),
          sha: commitSha,
        }
      }
      return { endpoint, input }
    },
    [
      taskId,
      path,
      turnId,
      checkoutId,
      working,
      branchComparison,
      checkpointKey,
      checkpointFingerprint,
      terminalId,
      repositoryId,
      sideThreadSnapshot,
      commitSha,
    ],
  )

  const fullFilesCache = useRef<{
    scope: string
    promise: Promise<{ before: string; after: string }>
  } | null>(null)
  const loadFullFiles = useCallback(() => {
    if (fullFilesCache.current?.scope === scope) return fullFilesCache.current.promise
    const { endpoint, input } = buildRequest({ full: true, patchOnly: false })
    const promise = request(endpoint, input, filePreviewSchema).then((loaded) => ({
      before: loaded.before?.text ?? '',
      after: loaded.after?.text ?? '',
    }))
    fullFilesCache.current = { scope, promise }
    void promise.catch(() => {
      if (fullFilesCache.current?.promise === promise) fullFilesCache.current = null
    })
    return promise
  }, [scope, buildRequest, request])

  useEffect(() => {
    let active = true
    if (!taskId && !repositoryId) return
    if (cachedMemoryPreview) {
      if (!full && !patchOnly && !checkpointKey) setCompact({ scope, preview: cachedMemoryPreview })
      if (
        supportsFastPatch &&
        !forcedCompact &&
        !full &&
        !patchOnly &&
        !checkpointKey &&
        [cachedMemoryPreview.before, cachedMemoryPreview.after].some(
          (side) => side?.kind === 'text' && side.truncated,
        ) &&
        filePreviewMaxSideSize(cachedMemoryPreview) <= AUTO_HIGHLIGHT_DIFF_LIMIT
      ) {
        setAutoUpgradeKey(ownerKey)
      }
      return
    }
    const { endpoint, input } = buildRequest({ full, patchOnly })
    const load = () =>
      active ? request(endpoint, input, filePreviewSchema) : Promise.resolve(null)
    const pending = checkpointKey
      ? readSavedCheckpointPreview(readCache, checkpointKey, connected ? load : undefined)
      : load()
    void pending.then(
      (loaded) => {
        if (!active) return
        if (loaded && cacheableInMemory && canCacheFilePreview(loaded, full)) {
          previewMemoryCache.set(memoryCacheKey, loaded)
        }
        if (!full && !patchOnly && loaded && !checkpointKey) setCompact({ scope, preview: loaded })
        // Deferred/side-thread previews may not include sizes in metadata; on runtimes that
        // support fast patch previews, auto-upgrade once the compact response reports <= 2 MB.
        if (
          supportsFastPatch &&
          !forcedCompact &&
          !full &&
          !patchOnly &&
          !checkpointKey &&
          loaded &&
          [loaded.before, loaded.after].some((side) => side?.kind === 'text' && side.truncated) &&
          filePreviewMaxSideSize(loaded) <= AUTO_HIGHLIGHT_DIFF_LIMIT
        ) {
          setAutoUpgradeKey(ownerKey)
        }
        setResult({ key, cache: readCache, preview: loaded, error: '' })
      },
      (cause: unknown) => {
        if (active)
          setResult({
            key,
            cache: readCache,
            preview: null,
            error: cause instanceof Error ? cause.message : String(cause),
          })
      },
    )
    return () => {
      active = false
    }
  }, [
    buildRequest,
    cacheableInMemory,
    cachedMemoryPreview,
    request,
    readCache,
    connected,
    checkpointKey,
    taskId,
    repositoryId,
    key,
    memoryCacheKey,
    scope,
    full,
    patchOnly,
    supportsFastPatch,
    forcedCompact,
    ownerKey,
  ])

  const lowerPath = file.path.toLowerCase()
  const isDelimited = lowerPath.endsWith('.csv') || lowerPath.endsWith('.tsv')
  const isNotebook = lowerPath.endsWith('.ipynb')
  const canRichView =
    richDataViewersSupported && Boolean(diff && current?.preview && (isDelimited || isNotebook))

  const draftAction = taskId ? (
    <Button
      size="sm"
      variant="ghost"
      className="h-6 px-2 text-micro"
      onClick={() => {
        window.dispatchEvent(
          new CustomEvent('dovo:append-draft', {
            detail: { taskId, text: `@${path}` },
          }),
        )
        setAddedToDraft(true)
      }}
    >
      {addedToDraft ? 'Added to draft' : 'Add to draft'}
    </Button>
  ) : null

  const activeCsvDraft = csvDrafts[ownerKey]
  const updateCsvDraft = useCallback(
    (next: CsvDraftState | undefined) => {
      setCsvDrafts((prev) => {
        if (!next) {
          if (!(ownerKey in prev)) return prev
          const copy = { ...prev }
          delete copy[ownerKey]
          return copy
        }
        return { ...prev, [ownerKey]: next }
      })
    },
    [ownerKey],
  )

  if (diff && current?.preview && (hasPatchDiff || hasFullText)) {
    if (canRichView && richView && hasFullText) {
      return (
        <div
          className={
            isNotebook ? 'space-y-3 p-4 text-xs' : 'flex min-h-0 flex-1 flex-col gap-3 p-4 text-xs'
          }
        >
          <div className="flex shrink-0 items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              {isNotebook ? 'Notebook view' : 'Table view'} · {file.path}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => setRichView(false)}>
              Show diff view
            </Button>
          </div>
          {isNotebook ? (
            <InteractiveJupyterViewer
              contents={diff.after}
              beforeContents={diff.before || undefined}
            />
          ) : (
            <EditableCsvViewer
              key={ownerKey}
              initialText={diff.after}
              filePath={file.path}
              draft={activeCsvDraft}
              onDraftChange={updateCsvDraft}
              onSave={
                working && taskId && connected
                  ? async (nextText) => {
                      await request(
                        '/api/tasks/files/write',
                        {
                          id: taskId,
                          checkoutId,
                          path: file.path,
                          contents: nextText,
                          expectedContents: diff.after,
                        },
                        Schema.Unknown,
                      )
                      setAttempt((v) => v + 1)
                    }
                  : undefined
              }
            />
          )}
        </div>
      )
    }

    const richViewAction = canRichView ? (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-micro"
        onClick={() => {
          if (!hasFullText) setManualFullKey(ownerKey)
          setRichView(true)
        }}
      >
        {isNotebook
          ? 'Open notebook view'
          : activeCsvDraft?.dirty
            ? 'Open table view (unsaved edits)'
            : 'Open table view'}
      </Button>
    ) : null

    const headerActions = (
      <>
        {richViewAction}
        {draftAction}
      </>
    )

    if (checkpointKey && renderCheckpointDiff && hasFullText) {
      const diffNode = renderCheckpointDiff({
        ...file,
        before: diff.before,
        after: diff.after,
        preview: undefined,
      })
      if (!canRichView) return diffNode
      return (
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex shrink-0 justify-end border-b bg-muted/20 px-3 py-1.5">
            {richViewAction}
          </div>
          <div className="min-h-0 flex-1">{diffNode}</div>
        </div>
      )
    }

    return (
      <CheckpointDiff
        file={diff}
        patch={hasPatchDiff ? current.preview.patch : undefined}
        beforeSize={current.preview.before?.size ?? file.preview?.before?.size}
        afterSize={current.preview.after?.size ?? file.preview?.after?.size}
        loadFullFiles={hasPatchDiff && !hasFullText ? loadFullFiles : undefined}
        headerActions={headerActions}
        split={split}
      />
    )
  }

  if (checkpointKey && !preview) {
    return (
      <div className="space-y-3 p-4 text-xs">
        {error ? (
          <>
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              {uiText('Retry')}
            </Button>
          </>
        ) : current && connected ? (
          <>
            <p role="alert" className="text-muted-foreground">
              Saved diff could not be loaded.
            </p>
            <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              {uiText('Retry')}
            </Button>
          </>
        ) : (
          <p role="status" className="text-muted-foreground">
            {current && !connected ? 'Reconnect to open this file.' : 'Loading full diff…'}
          </p>
        )}
      </div>
    )
  }

  const truncatedText = Boolean(
    current?.preview &&
    [current.preview.before, current.preview.after].some(
      (side) => side?.kind === 'text' && side.truncated,
    ),
  )
  const overAutoLimit = filePreviewMaxSideSize(preview ?? file.preview) > AUTO_HIGHLIGHT_DIFF_LIMIT

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto">
      <div className="space-y-3 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">
            {filePreviewLabel(file)} ·{' '}
            {working
              ? 'Current working checkout · preview only.'
              : file.preview?.kind === 'submodule' ||
                  preview?.before?.kind === 'submodule' ||
                  preview?.after?.kind === 'submodule'
                ? 'Submodule commit references saved in Git.'
                : 'Full contents saved in Git.'}
          </p>
          {draftAction}
        </div>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : !current && (taskId || repositoryId) ? (
          <p role="status" className="text-muted-foreground">
            {full ? 'Loading full diff…' : patchOnly ? 'Loading diff…' : 'Loading compact preview…'}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {(truncatedText || error) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCompactKey('')
                setManualFullKey(ownerKey)
                setAttempt((value) => value + 1)
              }}
            >
              {full ? 'Retry full diff' : 'Load full diff'}
            </Button>
          )}
          {full && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setManualFullKey('')
                setAutoUpgradeKey('')
                setCompactKey(ownerKey)
              }}
            >
              Show compact preview
            </Button>
          )}
        </div>
        {full && (current?.preview?.before?.truncated || current?.preview?.after?.truncated) && (
          <p className="text-muted-foreground">
            This computer returned only a compact preview. Update it to load larger text diffs.
          </p>
        )}
        {(full || truncatedText) && (
          <p className="text-muted-foreground">
            {overAutoLimit
              ? 'Files over 2 MB show a compact preview automatically. Full text diffs support up to 8 MB per side.'
              : 'Text diffs support up to 8 MB per side.'}{' '}
            {working ? 'The working file is unchanged.' : 'Full snapshots remain saved.'}
          </p>
        )}
        {isHtmlPreview && (
          <HtmlArtifactSearchAndCommentBar
            artifactText={preview?.after?.text ?? file.after ?? ''}
            selectedText={selectedHtmlText || undefined}
            annotations={htmlAnnotations}
            onAddAnnotation={async (comment) => {
              const snippet = selectedHtmlText || file.path
              const res = await request(
                '/api/artifacts/annotations',
                { action: 'add', artifactId: htmlArtifactId, selectedText: snippet, comment },
                Schema.Unknown,
              )
              const created = (res as { annotation?: HtmlArtifactAnnotation })?.annotation
              if (created) setHtmlAnnotations((prev) => [...prev, created])
              if (taskId) {
                const quote = selectedHtmlText ? `> ${selectedHtmlText}\n` : ''
                window.dispatchEvent(
                  new CustomEvent('dovo:append-draft', {
                    detail: {
                      taskId,
                      text: `@${file.path}\n${quote}${comment}`,
                    },
                  }),
                )
              }
              setSelectedHtmlText('')
            }}
          />
        )}
        <div
          className="grid gap-3 sm:grid-cols-2"
          onMouseUp={
            isHtmlPreview
              ? () => {
                  const sel = window.getSelection()?.toString().trim() ?? ''
                  if (sel) setSelectedHtmlText(sel.slice(0, 500))
                }
              : undefined
          }
        >
          {(['before', 'after'] as const).map((name) => {
            const side = preview?.[name]
            const metadata = file.preview?.[name]
            const size = side?.size ?? metadata?.size ?? 0
            const showSize =
              (side || metadata) && side?.kind !== 'submodule' && metadata?.mode !== '160000'
            return (
              <section key={name} className="min-w-0 overflow-hidden rounded-md border">
                <div className="flex items-center justify-between gap-2 border-b bg-muted/20 px-3 py-2">
                  <p className="font-medium">
                    {name === 'before' ? 'Before' : 'After'}
                    {showSize ? ` · ${fileSizeLabel(size)}` : ''}
                  </p>
                  {side?.truncated && (
                    <span className="text-micro text-muted-foreground">First 64 KB</span>
                  )}
                </div>
                {side?.image ? (
                  <div className="p-3">
                    <img
                      src={side.image}
                      alt={`${name} preview of ${file.path}`}
                      className="max-h-96 max-w-full object-contain"
                    />
                  </div>
                ) : side?.text !== undefined ? (
                  <HighlightedCodeExcerpt
                    path={file.path}
                    contents={side.text}
                    label={`${name} preview of ${file.path}`}
                  />
                ) : side ? (
                  <p className="p-3 text-muted-foreground">
                    {side.notice ?? 'Binary contents saved. No text preview.'}
                  </p>
                ) : preview ? (
                  <p className="p-3 text-muted-foreground">File absent.</p>
                ) : metadata ? (
                  <p className="break-all p-3 font-mono text-muted-foreground">{metadata.hash}</p>
                ) : null}
                {side?.truncated && (
                  <p className="border-t bg-muted/10 px-3 py-2 text-micro text-muted-foreground">
                    First 64 KB shown. Load the full diff to compare changes beyond this preview.
                  </p>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
