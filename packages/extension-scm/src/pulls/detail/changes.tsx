import {
  pullBatchReviewResponseSchema,
  pullCommentStatusResponse,
  pullDetailSchema,
  randomUUID,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  buildPullReviewObjective,
  pullCommentsByFile,
  type PullReviewSelection,
} from '@dovo/protocol'
import {
  pullFileFingerprint,
  createReviewFileLookup,
  orderReviewFiles,
  pullFileKind,
  githubWithheldPatch,
  type FileKind,
} from '@dovo/protocol'
import { useFileReview } from '@dovo/studio-core'
import {
  Button,
  ChangeSummary,
  Checkbox,
  ChoicePicker,
  FileReviewControls,
  OrganizeReview,
  ReviewFiles,
  SearchField,
  Textarea,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Copy,
  MessageSquareWarning,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppPreferences, whitespaceOnlyPatch } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { pullLineCommentResponse, type PullDetail, readAppPreferences } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { PullPatch } from './patch'
import { emptyPullLineDraft, usePullLineDrafts } from './line-drafts'
import { pullReviewDraftScope } from '@dovo/studio-core/pull-code-review'
import { DeferredPullFile } from './deferred-file'
import { PullComments } from './comments'
import { createPullStateCache, useRetainedPullState, usePullStateKey } from '../retained-state'
import { integrationMutationError } from '../../connections/mutation-error'
import {
  approvalIsOutdated,
  usePendingReview,
  withDecision,
  withoutSubmitted,
  type PendingReview,
} from './pending-review'
const selectedFileCache = createPullStateCache<string>(30)

function isTestFilePath(path: string): boolean {
  const lower = path.toLowerCase()
  return (
    /(^|\/)(__tests__|__mocks__|tests?)\//.test(lower) ||
    /\.(test|spec)\.[a-z0-9]+$/.test(lower) ||
    /_test\.[a-z0-9]+$/.test(lower)
  )
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export function findNextUnresolvedCommentFile(
  files: ReadonlyArray<{ path: string }>,
  commentsByPath: ReadonlyMap<string, ReadonlyArray<{ resolved?: boolean }>>,
  currentPath: string,
): { path: string; unresolvedCount: number } | null {
  const unresolvedPaths: Array<{ path: string; count: number }> = []
  let totalUnresolved = 0
  for (const file of files) {
    const count = (commentsByPath.get(file.path) ?? []).filter(
      (comment) => comment.resolved === false,
    ).length
    if (count > 0) {
      unresolvedPaths.push({ path: file.path, count })
      totalUnresolved += count
    }
  }
  if (!unresolvedPaths.length) return null
  const currentIdx = files.findIndex((file) => file.path === currentPath)
  const ordered =
    currentIdx >= 0 ? [...files.slice(currentIdx + 1), ...files.slice(0, currentIdx + 1)] : files
  for (const candidate of ordered) {
    if (unresolvedPaths.some((entry) => entry.path === candidate.path)) {
      return { path: candidate.path, unresolvedCount: totalUnresolved }
    }
  }
  return { path: unresolvedPaths[0]!.path, unresolvedCount: totalUnresolved }
}
export function PullChanges({
  discussionScope,
  detail,
  active = true,
  repositoryId,
  onSteer,
  thread,
  onAskAgent,
  onPosted,
  embedded = false,
  initialFragment = '',
}: {
  discussionScope: string
  /** The explicitly linked thread that receives agent feedback instead of a new task. */
  thread?: { title: string; onAsk: (objective: string) => void }
  /** Opens the explicit conversation chooser for agent feedback. */
  onAskAgent?: (selection: PullReviewSelection) => void
  embedded?: boolean
  initialFragment?: string
  detail: PullDetail
  active?: boolean
  repositoryId: string
  onSteer: (objective: string, baseline?: { headSha: string; expectedDestination?: string }) => void
  onPosted: () => void
}) {
  const uiText = useInterfaceText()

  const revision = JSON.stringify([
    repositoryId,
    detail.destination,
    detail.pull.headSha,
    detail.pull.baseSha,
  ])
  const [loaded, setLoaded] = useState<{ revision: string; files: PullDetail['files'] }>({
    revision,
    files: [],
  })
  const [loadingFile, setLoadingFile] = useState('')
  const [loadError, setLoadError] = useState('')
  const reviewFiles = useMemo(
    () =>
      detail.files.map(
        (file) =>
          (loaded.revision === revision && loaded.files.find((item) => item.path === file.path)) ||
          file,
      ),
    [detail.files, loaded, revision],
  )
  const { hideWhitespaceChanges } = useAppPreferences()
  const [guidePath, setGuidePath] = useState('')
  const [filenameFilter, setFilenameFilter] = useState('')
  const [hideTests, setHideTests] = useState(false)
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set())
  const [copiedPath, setCopiedPath] = useState('')
  const [bulkViewedUndo, setBulkViewedUndo] = useState<{
    label: string
    snapshot: Array<{ path: string; fingerprint: string; viewed: boolean }>
  } | null>(null)
  const visibleFiles = useMemo(
    () =>
      reviewFiles.filter(
        (file) => file.path === guidePath || !hideWhitespaceChanges || !whitespaceOnlyPatch(file),
      ),
    [reviewFiles, hideWhitespaceChanges, guidePath],
  )
  const { headSha, baseSha } = detail.pull
  const fingerprints = useMemo(
    () =>
      new Map(
        visibleFiles.map((file) => [file.path, pullFileFingerprint(file, { headSha, baseSha })]),
      ),
    [visibleFiles, headSha, baseSha],
  )
  const reviewVersion = useMemo(() => JSON.stringify([...fingerprints]), [fingerprints])
  const review = useFileReview(
    { kind: 'pull', repositoryId, number: detail.pull.number },
    reviewVersion,
    active,
  )
  const fileState = useMemo(() => createReviewFileLookup(review.progress), [review.progress?.files])
  const [kind, setKind] = useState<FileKind>()
  const [related, setRelated] = useApplicationState(true)
  const normalizedFilter = filenameFilter.trim().toLowerCase()
  const files = useMemo(
    () =>
      orderReviewFiles(
        visibleFiles.filter(
          (file) =>
            (!kind || pullFileKind(file) === kind) &&
            (!hideTests || file.path === guidePath || !isTestFilePath(file.path)) &&
            (!normalizedFilter ||
              file.path.toLowerCase().includes(normalizedFilter) ||
              (file.previousPath?.toLowerCase().includes(normalizedFilter) ?? false)),
        ),
        review.progress?.groups ?? [],
        related,
      ),
    [visibleFiles, review.progress?.groups, related, kind, hideTests, guidePath, normalizedFilter],
  )
  const fileList = useMemo(
    () =>
      files.map((file) => {
        const state = fileState(file.path, fingerprints.get(file.path) ?? '')
        return {
          path: file.path,
          changeKind: pullFileKind(file),
          viewed: state?.viewed ?? false,
          changedSinceViewed: state?.changedSinceViewed,
          additions: file.additions ?? undefined,
          deletions: file.deletions ?? undefined,
        }
      }),
    [files, fileState, fingerprints],
  )
  const {
    request,
    connected,
    connection,
    pullFileLoadingSupported,
    pullCommentReceiptsSupported,
    batchedPullReviewSupported,
  } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    connection: store.connection,
    pullFileLoadingSupported: store.snapshot?.pullFileLoadingSupported === true,
    pullCommentReceiptsSupported: store.snapshot?.pullCommentReceiptsSupported === true,
    batchedPullReviewSupported: store.snapshot?.batchedPullReviewSupported === true,
  }))
  const batchReviewAvailable =
    batchedPullReviewSupported &&
    detail.pull.provider === 'github' &&
    (detail.capabilities?.actions.includes('inline-comment') ?? true)
  const draftKey = usePullStateKey(
    repositoryId,
    detail.pull.number,
    detail.pull.connectionId,
    detail.pull.url,
  )
  const [pendingReview, updatePendingReview] = usePendingReview(draftKey)
  const { body: batchBody } = pendingReview
  const approvalOutdated = approvalIsOutdated(pendingReview, headSha)
  const batchEvent = approvalOutdated ? 'COMMENT' : pendingReview.event
  const pendingComments = pendingReview.comments.filter((item) => item.revision === revision)
  const outdatedComments = pendingReview.comments.filter((item) => item.revision !== revision)
  const removePendingComments = (ids: readonly string[]) =>
    updatePendingReview((current) => ({
      ...current,
      comments: current.comments.filter((item) => !ids.includes(item.id)),
    }))
  const [batchDrawerOpen, setBatchDrawerOpen] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchStatus, setBatchStatus] = useState('')
  const [batchError, setBatchError] = useState('')
  const addPendingReviewComment = useCallback(
    (
      body: string,
      range: { start: number; end: number; side: 'additions' | 'deletions' },
      baseline: { path: string },
    ) => {
      setBatchStatus('')
      setBatchError('')
      updatePendingReview((current) => ({
        ...current,
        comments: [
          ...current.comments,
          {
            id: randomUUID(),
            revision,
            path: baseline.path,
            side: range.side,
            start: range.start,
            end: range.end,
            body,
          },
        ],
      }))
      setBatchDrawerOpen(true)
    },
    [revision, updatePendingReview],
  )
  const submitPendingReview = async () => {
    if (batchBusy || !connected || !!detail.stale || !active) return
    if (!pendingComments.length && !batchBody.trim() && batchEvent === 'COMMENT') {
      setBatchError('Add at least one pending comment or a summary note before submitting.')
      return
    }
    const submitted: PendingReview = { ...pendingReview, comments: pendingComments }
    setBatchBusy(true)
    setBatchError('')
    setBatchStatus('')
    try {
      const result = await request(
        '/api/scm/pulls/review-batch',
        {
          repositoryId,
          connectionId: detail.pull.connectionId,
          number: detail.pull.number,
          headSha: detail.pull.headSha,
          baseSha: detail.pull.baseSha,
          event: batchEvent,
          body: batchBody,
          comments: pendingComments.map(({ path, side, start, end, body }) => ({
            path,
            side,
            start,
            end,
            body,
          })),
        },
        pullBatchReviewResponseSchema,
      )
      updatePendingReview((current) => withoutSubmitted(current, submitted))
      setBatchDrawerOpen(false)
      setBatchStatus(
        result.batched
          ? `Submitted review with ${result.submittedCount} ${result.submittedCount === 1 ? 'comment' : 'comments'}.`
          : `Posted ${result.submittedCount} ${result.submittedCount === 1 ? 'comment' : 'comments'}.`,
      )
      onPosted()
    } catch (cause) {
      setBatchError(integrationMutationError(cause))
    } finally {
      setBatchBusy(false)
    }
  }
  const draftScope = useMemo(() => pullReviewDraftScope(connection ?? null), [connection])
  const readSubmission = useCallback(
    (submissionId: string) =>
      request('/api/scm/pulls/comment-status', { submissionId }, pullCommentStatusResponse),
    [request],
  )
  const commentsByPath = useMemo(
    () => pullCommentsByFile(detail.files, detail.comments),
    [detail.files, detail.comments],
  )
  const [split, setSplit] = useApplicationState(
      !embedded && readAppPreferences().diffLayout === 'split',
    ),
    [summaryExpanded, setSummaryExpanded] = useState(false)
  const cards = useRef(new Map<string, HTMLElement>())
  const [heights] = useState(() => new Map<string, number>())
  const [selected, setSelected] = useRetainedPullState(selectedFileCache, draftKey, '')
  const { drafts, update: updateDraft, error: draftError } = usePullLineDrafts(draftKey, draftScope)
  const selectFile = (path: string) => {
    setSelected(path)
    cards.current.get(path)?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  useEffect(() => {
    if (guidePath)
      cards.current.get(guidePath)?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [guidePath, files])
  const anchoredFragment = useRef('')
  useEffect(() => {
    if (!initialFragment) {
      anchoredFragment.current = ''
      return
    }
    if (!active || anchoredFragment.current === initialFragment) return
    const comment = detail.comments.find(
      (comment) =>
        comment.kind === 'inline' &&
        (comment.url.endsWith(initialFragment) || `#${comment.id}` === initialFragment),
    )
    if (!comment?.path) return
    const file = visibleFiles.find(
      (file) => file.path === comment.path || file.previousPath === comment.path,
    )
    if (file && kind && pullFileKind(file) !== kind) {
      setKind(undefined)
      return
    }
    if (file) {
      anchoredFragment.current = initialFragment
      selectFile(file.path)
    }
  }, [initialFragment, detail.comments, files, visibleFiles, kind, active])
  const selectedFile =
    files.find((file) => file.path === selected) ??
    (selected ? files.find((file) => file.previousPath === selected) : undefined) ??
    files[0]
  const expectedDestination = detail.destination ?? detail.pull.destination
  const draftBadges = useMemo(() => {
    const badges = new Map<string, 'draft' | 'stale' | 'pending'>()
    for (const comment of pendingComments) badges.set(comment.path, 'pending')
    for (const [path, draft] of drafts) {
      const hasDraft = Boolean(
        draft.body || draft.suggesting || draft.selection || draft.submissionId,
      )
      if (!hasDraft) continue
      const stale =
        !!draft.selection &&
        (draft.selection.headSha !== headSha ||
          draft.selection.baseSha !== baseSha ||
          draft.selection.expectedDestination !== expectedDestination)
      if (stale) badges.set(path, 'stale')
      else if (!badges.has(path)) badges.set(path, 'draft')
    }
    return badges
  }, [drafts, pendingComments, headSha, baseSha, expectedDestination])
  const allCollapsed = files.length > 0 && files.every((file) => collapsedPaths.has(file.path))
  const viewedVisibleCount = useMemo(
    () => fileList.reduce((total, entry) => total + (entry.viewed ? 1 : 0), 0),
    [fileList],
  )
  const nextUnresolvedTarget = useMemo(
    () => findNextUnresolvedCommentFile(files, commentsByPath, selectedFile?.path ?? ''),
    [commentsByPath, files, selectedFile?.path],
  )
  const applyBulkVisibleViewed = (nextViewed: boolean) => {
    if (!active || !review.ready || review.busy || !files.length) return
    const snapshot: Array<{ path: string; fingerprint: string; viewed: boolean }> = []
    let changed = 0
    for (const file of files) {
      const fp = fingerprints.get(file.path) ?? ''
      const state = fileState(file.path, fp)
      if (!state) continue
      snapshot.push({ path: file.path, fingerprint: fp, viewed: state.viewed })
      if (state.viewed !== nextViewed) {
        review.setViewed(file.path, fp, nextViewed)
        changed += 1
      }
    }
    if (changed > 0) {
      setBulkViewedUndo({
        label: nextViewed ? 'Marked visible viewed' : 'Unmarked visible',
        snapshot,
      })
    }
  }
  const undoBulkVisibleViewed = () => {
    if (!bulkViewedUndo || !active || !review.ready || review.busy) return
    for (const entry of bulkViewedUndo.snapshot) {
      review.setViewed(entry.path, entry.fingerprint, entry.viewed)
    }
    setBulkViewedUndo(null)
  }
  const jumpToNextUnresolved = () => {
    if (!nextUnresolvedTarget) return
    setCollapsedPaths((current) => {
      if (!current.has(nextUnresolvedTarget.path)) return current
      const next = new Set(current)
      next.delete(nextUnresolvedTarget.path)
      return next
    })
    selectFile(nextUnresolvedTarget.path)
  }
  const toggleCollapseAll = () => {
    if (allCollapsed) setCollapsedPaths(new Set())
    else setCollapsedPaths(new Set(files.map((file) => file.path)))
  }
  const toggleFileCollapsed = (path: string) => {
    setCollapsedPaths((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }
  useEffect(() => {
    if (!active || !files.length) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableElement(event.target)) return
      const currentIndex = selectedFile
        ? files.findIndex((file) => file.path === selectedFile.path)
        : 0
      const key = event.key
      if (key === 'j' || key === ']') {
        const next = files[Math.min(files.length - 1, currentIndex + 1)]
        if (next && next.path !== selectedFile?.path) {
          event.preventDefault()
          selectFile(next.path)
        }
      } else if (key === 'k' || key === '[') {
        const prev = files[Math.max(0, currentIndex - 1)]
        if (prev && prev.path !== selectedFile?.path) {
          event.preventDefault()
          selectFile(prev.path)
        }
      } else if (key === 'n') {
        const nextUnviewed = [
          ...fileList.slice(currentIndex + 1),
          ...fileList.slice(0, currentIndex),
        ].find((item) => !item.viewed)
        if (nextUnviewed) {
          event.preventDefault()
          selectFile(nextUnviewed.path)
        }
      } else if (key === 'p') {
        const prior = [
          ...fileList.slice(0, currentIndex).reverse(),
          ...fileList.slice(currentIndex + 1).reverse(),
        ].find((item) => !item.viewed)
        if (prior) {
          event.preventDefault()
          selectFile(prior.path)
        }
      } else if (key === 'v' && selectedFile && review.ready && !review.busy) {
        const fp = fingerprints.get(selectedFile.path) ?? ''
        const state = fileState(selectedFile.path, fp)
        if (state) {
          event.preventDefault()
          review.setViewed(selectedFile.path, fp, !state.viewed)
        }
      } else if (key === 'c' && selectedFile) {
        const card = cards.current.get(selectedFile.path)
        const details = card?.querySelector<HTMLDetailsElement>('details')
        if (details) {
          event.preventDefault()
          setCollapsedPaths((current) => {
            if (!current.has(selectedFile.path)) return current
            const next = new Set(current)
            next.delete(selectedFile.path)
            return next
          })
          details.open = true
          details.querySelector<HTMLInputElement>('input[name="line"]')?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, files, fileList, selectedFile, review, fingerprints, fileState])
  if (!detail.files.length && !drafts.size)
    return <p className="p-4 text-xs text-muted-foreground">No changed files returned.</p>
  return (
    <section aria-label="Code changes" className="min-w-0">
      {draftError && (
        <p role="alert" className="p-2 text-xs text-destructive">
          {draftError}
        </p>
      )}
      {[...drafts]
        .filter(
          ([path, draft]) =>
            (draft.body || draft.suggesting || draft.submissionId) &&
            !files.some((file) => file.path === path),
        )
        .map(([path, draft]) => (
          <details key={path} className="border-b p-2 text-xs">
            <summary>Saved comment on {path}</summary>
            <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.body}</pre>
            {draft.suggesting && (
              <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {draft.replacement}
              </pre>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => updateDraft(path, () => emptyPullLineDraft)}
            >
              Discard draft
            </Button>
          </details>
        ))}
      <ChangeSummary
        title={`${files.length} ${files.length === 1 ? 'file' : 'files'} · ${fileList.filter((file) => file.viewed).length} viewed`}
        files={visibleFiles}
        expanded={summaryExpanded}
        onExpandedChange={setSummaryExpanded}
        value={kind}
        onChange={setKind}
        total={hideWhitespaceChanges ? undefined : detail.pull.changedFiles}
      >
        <div className="flex max-h-80 min-h-0 flex-col overflow-hidden">
          <ReviewFiles
            showTypeFilters={false}
            showChangeBars
            draftBadges={draftBadges}
            files={fileList}
            groups={review.progress?.groups ?? []}
            related={related}
            onRelatedChange={setRelated}
            selected={selectedFile?.path ?? ''}
            onSelect={selectFile}
          />
        </div>
      </ChangeSummary>
      <div className="flex flex-wrap items-center justify-between gap-2 py-1">
        <OrganizeReview
          disabled={!active}
          onOpenFile={(path) => {
            setGuidePath(path)
            setKind(undefined)
            setHideTests(false)
            setFilenameFilter('')
            selectFile(path)
          }}
          review={review}
          onOrganized={() => setRelated(true)}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <SearchField
            aria-label="Filter changed files by path"
            placeholder="Filter files…"
            value={filenameFilter}
            onValueChange={setFilenameFilter}
            clearLabel="Clear file filter"
            className="h-7 w-40 text-xs"
          />
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border-hairline px-2 py-1 text-xs text-muted-foreground hover:text-foreground">
            <Checkbox
              aria-label="Hide test files"
              checked={hideTests}
              onCheckedChange={(checked) => setHideTests(checked === true)}
            />
            <span>Hide tests</span>
          </label>
          {files.length > 0 && review.ready && (
            <>
              {bulkViewedUndo && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={!active || review.busy}
                  onClick={undoBulkVisibleViewed}
                >
                  <RotateCcw aria-hidden="true" className="size-3" />
                  Undo
                </Button>
              )}
              {viewedVisibleCount < files.length && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 px-2 text-xs"
                  disabled={!active || review.busy}
                  onClick={() => applyBulkVisibleViewed(true)}
                >
                  <CheckCheck aria-hidden="true" className="size-3" />
                  Mark visible viewed
                </Button>
              )}
              {viewedVisibleCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  disabled={!active || review.busy}
                  onClick={() => applyBulkVisibleViewed(false)}
                >
                  Unmark all
                </Button>
              )}
            </>
          )}
          {nextUnresolvedTarget && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-xs text-status-warning hover:text-status-warning"
              onClick={jumpToNextUnresolved}
            >
              <MessageSquareWarning aria-hidden="true" className="size-3" />
              Next unresolved ({nextUnresolvedTarget.unresolvedCount})
            </Button>
          )}
          {files.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={toggleCollapseAll}
            >
              {allCollapsed ? 'Expand all' : 'Collapse all'}
            </Button>
          )}
          {batchReviewAvailable && (
            <Button
              type="button"
              size="sm"
              variant={pendingComments.length > 0 ? 'default' : 'outline'}
              className="h-7 gap-1.5 px-2.5 text-xs"
              aria-expanded={batchDrawerOpen}
              onClick={() => setBatchDrawerOpen((open) => !open)}
            >
              <Send aria-hidden="true" className="size-3" />
              <span>
                {pendingComments.length > 0
                  ? `Finish review (${pendingComments.length})`
                  : batchBody.trim() || outdatedComments.length > 0
                    ? 'Continue review'
                    : 'Review batch'}
              </span>
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            aria-pressed={split}
            onClick={() => setSplit((v) => !v)}
          >
            {split ? 'Split diff' : 'Unified diff'}
          </Button>
        </div>
      </div>
      {batchStatus && (
        <p role="status" className="py-1 text-xs text-status-success">
          {batchStatus}
        </p>
      )}
      {batchReviewAvailable && batchDrawerOpen && (
        <section
          aria-label="Pending pull request review"
          className="my-2 space-y-2.5 rounded-xl border border-primary/30 bg-surface-l2/80 p-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-ink-primary">
              Pending review · {pendingComments.length}{' '}
              {pendingComments.length === 1 ? 'inline comment' : 'inline comments'}
            </div>
            <div className="flex items-center gap-2">
              <ChoicePicker
                aria-label="Review decision"
                className="h-7 w-auto text-xs"
                value={batchEvent}
                disabled={batchBusy}
                onValueChange={(value) =>
                  updatePendingReview((current) =>
                    withDecision(
                      current,
                      value === 'APPROVE' || value === 'REQUEST_CHANGES' ? value : 'COMMENT',
                      headSha,
                    ),
                  )
                }
              >
                <option value="COMMENT">Comment</option>
                <option value="APPROVE">Approve</option>
                <option value="REQUEST_CHANGES">Request changes</option>
              </ChoicePicker>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={batchBusy}
                onClick={() => setBatchDrawerOpen(false)}
              >
                Hide
              </Button>
            </div>
          </div>
          {approvalOutdated && (
            <p role="status" className="text-status-warning">
              You chose Approve on an earlier revision. New commits arrived, so the decision is
              Comment again. Your summary is unchanged. Review the new commits before you approve.
            </p>
          )}
          {pendingComments.length > 0 && (
            <ul className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
              {pendingComments.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-2 rounded-md border border-border-hairline bg-background/70 px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => selectFile(item.path)}
                  >
                    <span className="block font-mono text-micro text-ink-secondary">
                      {item.path}:{item.start}
                      {item.end !== item.start ? `-${item.end}` : ''} (
                      {item.side === 'additions' ? 'new' : 'old'})
                    </span>
                    <span className="line-clamp-2 text-xs text-ink-primary">{item.body}</span>
                  </button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove pending comment on ${item.path}:${item.start}`}
                    disabled={batchBusy}
                    onClick={() => removePendingComments([item.id])}
                  >
                    <Trash2 aria-hidden="true" className="size-3" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {outdatedComments.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-ink-secondary">
                The PR changed after you wrote these. They are kept here but not submitted. Add them
                again on the current lines.
              </p>
              <ul
                aria-label="Comments on an earlier commit"
                className="max-h-40 space-y-1.5 overflow-y-auto pr-1"
              >
                {outdatedComments.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start justify-between gap-2 rounded-md border border-border-hairline bg-background/70 px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="block font-mono text-micro text-ink-secondary">
                        {item.path}:{item.start}
                        {item.end !== item.start ? `-${item.end}` : ''}
                      </span>
                      <span className="whitespace-pre-wrap break-words text-xs text-ink-primary">
                        {item.body}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove earlier comment on ${item.path}:${item.start}`}
                      disabled={batchBusy}
                      onClick={() => removePendingComments([item.id])}
                    >
                      <Trash2 aria-hidden="true" className="size-3" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Textarea
            aria-label="Review summary comment"
            placeholder="Optional summary comment for this review…"
            rows={2}
            value={batchBody}
            disabled={batchBusy}
            onChange={(event) => {
              const body = event.target.value
              updatePendingReview((current) => ({ ...current, body }))
            }}
            className="text-xs"
          />
          {batchError && (
            <p role="alert" className="text-xs text-destructive">
              {batchError}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {pendingComments.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={batchBusy}
                onClick={() => removePendingComments(pendingComments.map((item) => item.id))}
              >
                Clear pending
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1.5 px-3 text-xs"
              disabled={batchBusy || !connected || !!detail.stale || !active}
              onClick={() => void submitPendingReview()}
            >
              <Send aria-hidden="true" className="size-3" />
              {batchBusy ? 'Submitting review…' : 'Submit review'}
            </Button>
          </div>
        </section>
      )}
      {files.length > 1 && (
        <div
          aria-label="Pinned file review controls"
          className="sticky -top-4 z-20 -mx-4 bg-background shadow-sm"
        >
          <FileReviewControls
            files={fileList}
            selected={selectedFile?.path ?? ''}
            onSelect={selectFile}
            onViewed={(viewed) => {
              if (selectedFile)
                review.setViewed(
                  selectedFile.path,
                  fingerprints.get(selectedFile.path) ?? '',
                  viewed,
                )
            }}
            disabled={
              !active ||
              !review.ready ||
              !selectedFile ||
              !fileState(selectedFile.path, fingerprints.get(selectedFile.path) ?? '')
            }
            busy={review.busy}
            error={review.error}
            onRetry={review.reload}
          />
        </div>
      )}
      {files.length <= 1 && review.error && (
        <p role="alert" className="flex items-center gap-2 text-xs text-destructive">
          {review.error}
          <Button size="sm" variant="ghost" onClick={review.reload}>
            {uiText('Retry')}
          </Button>
        </p>
      )}
      <div className="min-w-0 space-y-4 py-2">
        {!files.length && <p className="p-4 text-xs text-muted-foreground">No matching files.</p>}
        {files.map((file) => {
          const comments = commentsByPath.get(file.path) ?? []
          const fingerprint = fingerprints.get(file.path) ?? ''
          const state = fileState(file.path, fingerprint)
          const withheld = detail.pull.provider === 'github' && githubWithheldPatch(file)
          const collapsed = collapsedPaths.has(file.path)
          const fileBadge = draftBadges.get(file.path)
          const filePendingCount = pendingComments.filter((item) => item.path === file.path).length
          return (
            <article
              key={file.path}
              ref={(element) => {
                if (element) cards.current.set(file.path, element)
                else cards.current.delete(file.path)
              }}
              className="scroll-mt-28 overflow-hidden rounded-xl border bg-card/30"
            >
              <div className="px-3 pb-3">
                <div className="flex flex-wrap items-center gap-2 py-3">
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${file.path}`}
                    onClick={() => toggleFileCollapsed(file.path)}
                    className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {collapsed ? (
                      <ChevronRight aria-hidden="true" className="size-3.5" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="size-3.5" />
                    )}
                  </button>
                  <span className="min-w-0 flex-1 break-all font-mono text-xs">
                    {file.previousPath ? `${file.previousPath} → ` : ''}
                    {file.path}
                  </span>
                  {fileBadge && (
                    <span
                      className={
                        fileBadge === 'stale'
                          ? 'rounded bg-status-warning/20 px-1.5 py-0.5 text-micro font-medium text-status-warning'
                          : fileBadge === 'pending'
                            ? 'rounded bg-primary/15 px-1.5 py-0.5 text-micro font-medium text-primary'
                            : 'rounded bg-status-info/15 px-1.5 py-0.5 text-micro font-medium text-status-info'
                      }
                    >
                      {fileBadge === 'stale'
                        ? 'Stale draft'
                        : fileBadge === 'pending'
                          ? `${filePendingCount} pending`
                          : 'Unsent draft'}
                    </span>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                    title={`Copy ${file.path}`}
                    onClick={() => {
                      void copyTextToClipboard(file.path)
                        .then(() => {
                          setCopiedPath(file.path)
                          setTimeout(
                            () => setCopiedPath((curr) => (curr === file.path ? '' : curr)),
                            1500,
                          )
                        })
                        .catch(() => {})
                    }}
                  >
                    <Copy aria-hidden="true" className="size-3" />
                    {copiedPath === file.path ? 'Copied' : 'Copy path'}
                  </Button>
                  <span className="text-xs">
                    {!withheld && file.additions !== null && (
                      <span className="text-status-success">+{file.additions}</span>
                    )}{' '}
                    {!withheld && file.deletions !== null && (
                      <span className="text-status-error">−{file.deletions}</span>
                    )}
                  </span>
                  <label className="flex items-center gap-1 text-xs">
                    <Checkbox
                      checked={state?.viewed ?? false}
                      disabled={!active || !review.ready || review.busy || !state}
                      aria-label={`Viewed ${file.path}`}
                      aria-description={
                        state?.changedSinceViewed ? uiText('Changed since viewed') : undefined
                      }
                      onCheckedChange={(checked) =>
                        review.setViewed(file.path, fingerprint, checked === true)
                      }
                    />
                    {state?.changedSinceViewed ? (
                      <span className="text-status-warning">{uiText('Changed since viewed')}</span>
                    ) : (
                      'Viewed'
                    )}
                  </label>
                </div>
                {!collapsed && (
                  <DeferredPullFile
                    file={file}
                    heights={heights}
                    pinned={selectedFile?.path === file.path || !!drafts.get(file.path)?.selection}
                  >
                    {file.patchOmitted && (
                      <div className="space-y-2 py-2 text-xs">
                        <p>GitLab omitted this patch.</p>
                        {pullFileLoadingSupported ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!connected || !!detail.stale || !!loadingFile}
                            onClick={() => {
                              setLoadingFile(file.path)
                              setLoadError('')
                              void request(
                                '/api/scm/pulls/detail',
                                {
                                  repositoryId,
                                  number: detail.pull.number,
                                  filePath: file.path,
                                  headSha: detail.pull.headSha,
                                  baseSha: detail.pull.baseSha,
                                  connectionId: detail.pull.connectionId,
                                  expectedDestination: detail.destination,
                                },
                                pullDetailSchema,
                              )
                                .then(
                                  (result) => {
                                    const patch = result.files.find(
                                      (item) => item.path === file.path,
                                    )
                                    if (!patch?.patch) {
                                      setLoadError(
                                        result.warnings.join(' ') ||
                                          'GitLab did not return this patch. Open it on GitLab.',
                                      )
                                      return
                                    }
                                    setLoaded((current) => ({
                                      revision,
                                      files: [
                                        ...(current.revision === revision
                                          ? current.files.filter((item) => item.path !== file.path)
                                          : []),
                                        patch,
                                      ],
                                    }))
                                  },
                                  (cause: unknown) => setLoadError(String(cause)),
                                )
                                .finally(() => setLoadingFile(''))
                            }}
                          >
                            {loadingFile === file.path ? 'Loading patch…' : 'Load this patch'}
                          </Button>
                        ) : (
                          <p>Update this computer to load omitted patches.</p>
                        )}
                        {loadError && <p role="alert">{loadError}</p>}
                      </div>
                    )}
                    <PullPatch
                      key={file.path}
                      file={file}
                      draft={drafts.get(file.path)}
                      onDraft={(update) => updateDraft(file.path, update)}
                      commentDisabled={!connected || !!detail.stale || !active}
                      headSha={detail.pull.headSha}
                      baseSha={detail.pull.baseSha}
                      readSubmission={pullCommentReceiptsSupported ? readSubmission : undefined}
                      expectedDestination={detail.destination ?? detail.pull.destination}
                      split={split}
                      provider={detail.pull.provider}
                      allowAgent={!repositoryId.startsWith('http')}
                      agentAction={
                        thread
                          ? {
                              option: `“${thread.title}”`,
                              submit: `Ask in “${thread.title}”`,
                              clears: true,
                            }
                          : onAskAgent
                            ? { option: 'Agent', submit: 'Ask agent…', clears: false }
                            : undefined
                      }
                      allowInlineComment={
                        detail.capabilities?.actions.includes('inline-comment') ?? true
                      }
                      allowInlineRange={detail.capabilities?.inlineRange ?? true}
                      batchReviewEnabled={batchReviewAvailable}
                      onAddPendingReview={
                        batchReviewAvailable && connected && !detail.stale && active
                          ? addPendingReviewComment
                          : undefined
                      }
                      onComment={
                        connected && !detail.stale && active
                          ? async (body, range, destination, baseline) => {
                              const stale =
                                baseline.headSha !== detail.pull.headSha ||
                                baseline.baseSha !== detail.pull.baseSha
                              if (destination === 'github') {
                                if (stale)
                                  throw new Error(
                                    'The PR changed while you were writing. Choose new lines before posting.',
                                  )
                                const submissionId = pullCommentReceiptsSupported
                                  ? randomUUID()
                                  : undefined
                                if (submissionId)
                                  updateDraft(
                                    file.path,
                                    (draft) => ({ ...draft, submissionId }),
                                    true,
                                  )
                                await request(
                                  '/api/scm/pulls/comment',
                                  {
                                    repositoryId,
                                    number: detail.pull.number,
                                    headSha: baseline.headSha,
                                    baseSha: baseline.baseSha,
                                    expectedDestination: baseline.expectedDestination,
                                    connectionId: detail.pull.connectionId,
                                    path: baseline.path,
                                    body,
                                    ...range,
                                    ...(submissionId ? { submissionId } : {}),
                                  },
                                  pullLineCommentResponse,
                                )
                                if (submissionId)
                                  updateDraft(file.path, (draft) =>
                                    draft.submissionId === submissionId
                                      ? emptyPullLineDraft
                                      : draft,
                                  )
                                onPosted()
                              } else if (thread) {
                                if (stale)
                                  throw new Error(
                                    'The PR changed while you were writing. Your draft is preserved. Select lines on the current revision before asking the thread.',
                                  )
                                thread.onAsk(
                                  buildPullReviewObjective(detail, {
                                    question: body,
                                    path: baseline.path,
                                    ...range,
                                    code: baseline.code,
                                  }),
                                )
                              } else if (onAskAgent) {
                                if (stale)
                                  throw new Error(
                                    'The PR changed while you were writing. Your draft is preserved. Select lines on the current revision before asking an agent.',
                                  )
                                onAskAgent({
                                  question: body,
                                  path: baseline.path,
                                  ...range,
                                  code: baseline.code,
                                })
                              } else
                                onSteer(
                                  `Address this feedback on ${baseline.path}:${range.start}-${range.end} (${range.side === 'additions' ? 'new' : 'old'} version), PR commit ${baseline.headSha}:\n${body}\n\nReference patch at time of comment:\n${baseline.patch.slice(0, 1500)}`,
                                  baseline,
                                )
                            }
                          : undefined
                      }
                    />
                    {comments.length > 0 && (
                      <>
                        <h4 className="my-3 text-xs font-medium">
                          Feedback on this file ({comments.length})
                        </h4>
                        <PullComments
                          discussionScope={discussionScope}
                          comments={comments}
                          fragment={initialFragment}
                          fileBaseURL={
                            detail.fileBaseUrl ??
                            `${detail.pull.repositoryUrl}/blob/${detail.pull.headSha}/`
                          }
                          actionContext={{
                            repositoryId,
                            detail,
                            onDone: onPosted,
                          }}
                        />
                      </>
                    )}
                  </DeferredPullFile>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
