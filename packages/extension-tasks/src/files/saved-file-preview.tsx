import { Button } from '@dovo/studio-ui'
import { CheckpointDiff } from './saved-file-diff'
import { EditableCsvViewer, InteractiveJupyterViewer } from './rich-data-viewers'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Schema } from 'effect'
import {
  filePreviewLabel,
  filePreviewIdentity,
  changedFileFingerprint,
  filePreviewSchema,
  fileSizeLabel,
  readSavedCheckpointPreview,
  savedCheckpointPreviewKey,
  type FilePreview,
  type ChangedFile,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'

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
}) {
  const { request, activeRuntimeId, connection, connected, readCache, snapshot } = useWorkspace()
  const { repositoryId, terminalId } = workspaceCheckout ?? {}
  const [fullKey, setFullKey] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [addedToDraft, setAddedToDraft] = useState(false)
  const [richView, setRichView] = useState(false)
  useEffect(() => {
    setAddedToDraft(false)
    setRichView(false)
  }, [file.path, taskId])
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
  const full = fullKey === ownerKey
  const { path, before, after } = file
  const checkpointFingerprint = file.preview?.savedCheckpoint?.fingerprint
  const checkpointKey =
    checkpointFingerprint && taskId && turnId
      ? savedCheckpointPreviewKey(taskId, turnId, checkoutId, path, checkpointFingerprint)
      : undefined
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
  const key = JSON.stringify([scope, full, attempt])
  const [result, setResult] = useState<{
    key: string
    cache: typeof readCache
    preview: FilePreview | null
    error: string
  } | null>(null)
  const [compact, setCompact] = useState<{ scope: string; preview: FilePreview } | null>(null)
  const current =
    result?.key === key && (!checkpointKey || result.cache === readCache) ? result : null
  const preview = current?.preview ?? (full && compact?.scope === scope ? compact.preview : null)
  const completeText =
    preview &&
    [preview.before, preview.after].every(
      (side) => !side || (side.kind === 'text' && !side.truncated),
    )
  const diff = useMemo(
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
  useEffect(() => {
    let active = true
    if (!taskId && !repositoryId) return
    let endpoint = '/api/tasks/file/preview'
    let input: object = {
      id: taskId,
      path,
      turnId,
      checkoutId,
      working,
      branchComparison,
      full,
      checkpointFingerprint: checkpointKey ? checkpointFingerprint : undefined,
    }
    if (terminalId) {
      endpoint = '/api/terminals/workspace/changes'
      input = { id: terminalId, path, full }
    } else if (repositoryId) {
      endpoint = '/api/scm/file-preview'
      input = { repositoryId, path, full, comparison: 'working' }
    } else if (sideThreadSnapshot) {
      endpoint = '/api/tasks/side-thread/file-preview'
      input = { id: taskId, path, ...sideThreadSnapshot, full }
    } else if (commitSha) {
      endpoint = '/api/tasks/commits/file-preview'
      input = { id: taskId, path, checkoutId, full, sha: commitSha }
    }
    const load = () =>
      active ? request(endpoint, input, filePreviewSchema) : Promise.resolve(null)
    const pending = checkpointKey
      ? readSavedCheckpointPreview(readCache, checkpointKey, connected ? load : undefined)
      : load()
    void pending.then(
      (result) => {
        if (!active) return
        if (!full && result && !checkpointKey) setCompact({ scope, preview: result })
        setResult({ key, cache: readCache, preview: result, error: '' })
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
    request,
    readCache,
    connected,
    checkpointFingerprint,
    checkpointKey,
    taskId,
    turnId,
    commitSha,
    checkoutId,
    working,
    file.path,
    key,
    scope,
    full,
    branchComparison,
    repositoryId,
    terminalId,
    path,
  ])
  const lowerPath = file.path.toLowerCase()
  const isDelimited = lowerPath.endsWith('.csv') || lowerPath.endsWith('.tsv')
  const isNotebook = lowerPath.endsWith('.ipynb')
  const canRichView =
    snapshot?.richDataViewersSupported === true &&
    Boolean(diff && current?.preview && (isDelimited || isNotebook))

  if (diff && current?.preview) {
    if (canRichView && richView) {
      return (
        <div className="space-y-3 p-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              {isNotebook ? 'Notebook view' : 'Table view'} · {file.path}
            </span>
            <Button size="sm" variant="outline" onClick={() => setRichView(false)}>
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
              initialText={diff.after}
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
    const diffNode =
      checkpointKey && renderCheckpointDiff ? (
        renderCheckpointDiff({
          ...file,
          before: diff.before,
          after: diff.after,
          preview: undefined,
        })
      ) : (
        <CheckpointDiff file={diff} />
      )
    if (!canRichView) return diffNode
    return (
      <div className="space-y-2">
        <div className="flex justify-end px-4 pt-2">
          <Button size="sm" variant="outline" onClick={() => setRichView(true)}>
            {isNotebook ? 'Open notebook view' : 'Open table view'}
          </Button>
        </div>
        {diffNode}
      </div>
    )
  }
  if (checkpointKey) {
    return (
      <div className="space-y-3 p-4 text-xs">
        {error ? (
          <>
            <p role="alert" className="text-destructive">
              {error}
            </p>
            <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              Retry
            </Button>
          </>
        ) : (
          <p role="status">
            {current && !connected ? 'Reconnect to open this file.' : 'Loading full diff…'}
          </p>
        )}
      </div>
    )
  }
  return (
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
        {taskId && (
          <Button
            size="sm"
            variant="ghost"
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
        )}
      </div>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : !current && (taskId || repositoryId) ? (
        <p role="status">{full ? 'Loading full diff…' : 'Loading compact preview…'}</p>
      ) : null}
      {((current?.preview &&
        [current.preview.before, current.preview.after].some(
          (side) => side?.kind === 'text' && side.truncated,
        )) ||
        error) && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setFullKey(ownerKey)
            setAttempt((value) => value + 1)
          }}
        >
          {full ? 'Retry full diff' : 'Load full diff'}
        </Button>
      )}
      {full && (current?.preview?.before?.truncated || current?.preview?.after?.truncated) && (
        <p className="text-muted-foreground">
          This computer returned only a compact preview. Update it to load larger text diffs.
        </p>
      )}
      {full && (
        <Button size="sm" variant="ghost" onClick={() => setFullKey('')}>
          Show compact preview
        </Button>
      )}
      {(full || preview?.before?.truncated || preview?.after?.truncated) && (
        <p className="text-muted-foreground">
          Text diffs support up to 8 MB per side.{' '}
          {working ? 'The working file is unchanged.' : 'Full snapshots remain saved.'}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {(['before', 'after'] as const).map((name) => {
          const side = preview?.[name]
          const metadata = file.preview?.[name]
          return (
            <section key={name} className="min-w-0 rounded-md border p-3">
              <p className="mb-2 font-medium">
                {name === 'before' ? 'Before' : 'After'}
                {(side || metadata) && side?.kind !== 'submodule' && metadata?.mode !== '160000'
                  ? ` · ${fileSizeLabel(side?.size ?? metadata?.size ?? 0)}`
                  : ''}
              </p>
              {side?.image ? (
                <img
                  src={side.image}
                  alt={`${name} preview of ${file.path}`}
                  className="max-h-96 max-w-full object-contain"
                />
              ) : side?.text !== undefined ? (
                <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all font-mono">
                  {side.text || '(empty file)'}
                </pre>
              ) : side ? (
                <p className="text-muted-foreground">
                  {side.notice ?? 'Binary contents saved. No text preview.'}
                </p>
              ) : preview ? (
                <p className="text-muted-foreground">File absent.</p>
              ) : metadata ? (
                <p className="break-all font-mono text-muted-foreground">{metadata.hash}</p>
              ) : null}
              {side?.truncated && (
                <p className="mt-2 text-muted-foreground">
                  First 64 KB shown. Load the full diff to compare changes beyond this preview.
                </p>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
