import { useTaskReview } from './use-task-review'
import { LocalCommitDialog } from './local-commit-picker'
import { CodeReviewReport } from './code-review-report'
import { reviewFeatures, type ReviewTab } from './review-tabs-model'
import { ChangesMenu, type DiffSource } from './changes-menu'
import { ViewMenu } from './view-menu'
import { FileBlame, GitHistory, ScopedPatch } from './file-insights'
import type { CodeFinding } from '@dovo/protocol'
import {
  changedFileFingerprint,
  reviewFileFingerprint,
  createReviewFileLookup,
  orderReviewFiles,
  pullFileKind,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFileReview } from '@dovo/studio-core'
import { OrganizeReview, FileReviewControls } from '@dovo/studio-ui'
import { updateAppPreferences, useAppPreferences, whitespaceOnlyFile } from '@dovo/studio-core'
import { LinkedReview } from './linked-review'
import { IntentDiffPanel } from './tools/intent-diff'
import { FileCollision } from './tools/review-tools'
import { ExtensionPlacement } from '../studio-extensions/placement'
import { ChoicePicker } from '@dovo/studio-ui'
import { SavedFilePreview } from '../files/saved-file-preview'
import { useWorkingChangePreview } from '@dovo/studio-core/working-change-preview'
import { randomUUID, checkpointFiles } from '@dovo/protocol'
import { fileStats } from '../files/presentation'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useMemo, useRef, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLiveRefresh } from '../detail/live-refresh'
import { DiskActions } from './disk-actions'
import {
  CheckCheck,
  CircleHelp,
  FileDiff,
  FlaskConical,
  PanelRightClose,
  RotateCcw,
} from 'lucide-react'
import { pendingReviewComments, reviewFindings } from '@dovo/protocol'
import { ReviewFindings } from '../chat/thread/review-findings'
import { CommitBar } from './commit-bar'
import {
  responses,
  updateTask,
  type ChangedFile,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  EmptyState,
  IconButton,
  Input,
  Kbd,
  Popover,
  ErrorBoundary,
  Dialog,
  DialogContent,
  DialogTitle,
} from '@dovo/studio-ui'
import { FileTree } from './file-tree'
import { PierreEditor } from './pierre-editor'
import { Schema } from 'effect'
import { ReviewFeedback } from './review-feedback'
import { ReviewCommentsTray } from '../chat/thread/review-comments-tray'
import { ReviewAnnotationTray } from './review-annotation-tray'
import { useDiffOptions } from '@dovo/studio-ui/code-themes'
import type { LineAttributionSpan, ReviewAnnotation, SingleFileDiffMode } from '@dovo/protocol'
const selectPrimaryReviewWorkspace = (store: WorkspaceContextValue) => ({
  setWorkspace: store.setWorkspace,
  request: store.request,
  connected: store.connected,
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
  reviewTabs: reviewFeatures(store.snapshot).tabs.join(),
  frontierWorkflowsSupported: store.snapshot?.frontierWorkflowsSupported === true,
  selectedWorkingChangeSupported: Boolean(store.snapshot?.selectedWorkingChangeSupported),
  selectedCheckoutDiffSupported: store.snapshot?.selectedCheckoutDiffSupported === true,
  gitGraphSupported: Boolean(store.snapshot?.gitGraphSupported),
  batchedReviewAnnotationsSupported: Boolean(store.snapshot?.batchedReviewAnnotationsSupported),
  diffAttributionSupported: Boolean(store.snapshot?.diffAttributionSupported),
})
function PrimaryReviewPane({
  task,
  onClose,
  onReference,
  onCompareWorktrees,
  onEditingChange,
  initialFinding,
  initialTab = 'diff',
}: {
  task: Task
  initialFinding?: { path: string; line: number }
  initialTab?: ReviewTab
  onEditingChange?: (editing: boolean) => void
  onClose?: () => void
  onReference?: (text: string) => void
  onCompareWorktrees?: () => void
}) {
  const { hideWhitespaceChanges } = useAppPreferences()
  const uiText = useInterfaceText()
  const [hideTests, setHideTests] = useApplicationState(false)
  const [byPurpose, setByPurpose] = useApplicationState(false)
  const [split, setSplit] = useApplicationState(useDiffOptions().defaultSplit)
  const [commitsOpen, setCommitsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [viewedUndo, setViewedUndo] = useState<{
    label: string
    snapshot: Map<string, { fingerprint: string; viewed: boolean }>
  } | null>(null)
  const {
    setWorkspace,
    request,
    connected,
    activeRuntimeId,
    connection,
    reviewTabs,
    frontierWorkflowsSupported,
    selectedWorkingChangeSupported,
    selectedCheckoutDiffSupported,
    gitGraphSupported,
    batchedReviewAnnotationsSupported,
    diffAttributionSupported,
  } = useSelectedWorkspace(selectPrimaryReviewWorkspace)
  const [selected, setSelected] = useApplicationState(initialFinding?.path ?? '')
  const [focusedFinding, setFocusedFinding] = useApplicationState(initialFinding)
  const [requestedTab, setTab] = useApplicationState<ReviewTab>(initialTab)
  const [fileBarActions, setFileBarActions] = useState<HTMLDivElement | null>(null)
  const [reviewerId, setReviewerId] = useState('')
  const reviewer = { agentId: reviewerId, onAgent: setReviewerId }
  const hasFindingsTab = reviewTabs.split(',').includes('findings')
  const tab = reviewTabs.split(',').includes(requestedTab) ? requestedTab : 'diff'
  const codeReviewVersion = useMemo(
    () =>
      JSON.stringify([
        task.status,
        task.files.map((file) => [file.path, changedFileFingerprint(file)]),
      ]),
    [task.status, task.files],
  )
  const codeReview = useTaskReview(task.id, codeReviewVersion, !task.example)
  const [contextPreview, setContextPreview] = useApplicationState<{
    path: string
    line: number
    contents: string
  } | null>(null)
  const [reviewDiff, setReviewDiff] = useApplicationState<{
    files: ChangedFile[]
    omitted: string[]
  } | null>(null)
  const displayedPath = useRef('')
  const [editing, setEditing] = useApplicationState(false)
  const editingChanged = useCallback(
    (value: boolean) => {
      if (value) setSelected(displayedPath.current)
      setEditing(value)
      onEditingChange?.(value)
    },
    [onEditingChange],
  )
  const [reviewError, setReviewError] = useApplicationState('')
  const [batchedAnnotations, setBatchedAnnotations] = useApplicationState<ReviewAnnotation[]>([])
  const [showAiAttribution, setShowAiAttribution] = useApplicationState(false)
  const [attributionSpans, setAttributionSpans] = useApplicationState<LineAttributionSpan[]>([])
  const [annLine, setAnnLine] = useApplicationState('1')
  const [annNote, setAnnNote] = useApplicationState('')
  const [noteFormToggled, setNoteFormToggled] = useApplicationState<boolean | undefined>(undefined)
  const noteFormOpen = noteFormToggled ?? batchedAnnotations.length > 0
  const [singleDiffMode, setSingleDiffMode] = useApplicationState<SingleFileDiffMode>('all')
  const [blameOpen, setBlameOpen] = useApplicationState(false)
  const [historyOpen, setHistoryOpen] = useApplicationState(false)
  const [actionsOpen, setActionsOpen] = useApplicationState(
    () =>
      pendingReviewComments(task).length > 0 ||
      (!hasFindingsTab && reviewFindings(task).length > 0),
  )
  const [filesOpen, setFilesOpen] = useApplicationState(false)
  const [refreshBusy, setRefreshBusy] = useApplicationState(false)
  const { lastDiffScope } = useAppPreferences()
  const [source, setSourceState] = useApplicationState<DiffSource>(() => ({
    kind: lastDiffScope === 'branch' ? 'branch' : 'working',
  }))
  const setSource = useCallback(
    (next: DiffSource | ((prev: DiffSource) => DiffSource)) => {
      setSourceState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next
        if (resolved.kind === 'working' || resolved.kind === 'branch') {
          updateAppPreferences({ lastDiffScope: resolved.kind })
        }
        return resolved
      })
    },
    [setSourceState],
  )
  useEffect(() => {
    const handleOpenDiff = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string; path?: string }>).detail
      if (!detail || detail.taskId !== task.id || !detail.path) return
      setSelected(detail.path)
    }
    window.addEventListener('dovo:open-thread-diff', handleOpenDiff)
    return () => window.removeEventListener('dovo:open-thread-diff', handleOpenDiff)
  }, [task.id, setSelected])
  const commitSha = source.kind === 'commit' ? source.id : undefined
  const commitKey = JSON.stringify([
    activeRuntimeId,
    connection?.address,
    connection?.token,
    task.id,
    commitSha,
  ])
  const [commitResult, setCommitResult] = useApplicationState<{
    key: string
    files: ChangedFile[]
    error: string
  } | null>(null)
  const commitDiff = commitResult?.key === commitKey ? commitResult : null
  const [commitRetry, setCommitRetry] = useApplicationState(0)
  useEffect(() => {
    if (!commitSha || !connected) return
    let active = true
    setCommitResult(null)
    void request(
      '/api/tasks/commits/changes',
      { id: task.id, sha: commitSha },
      responses.files,
    ).then(
      (result) => {
        if (active) setCommitResult({ key: commitKey, files: result.files, error: '' })
      },
      (error: unknown) => {
        if (active)
          setCommitResult({
            key: commitKey,
            files: [],
            error: error instanceof Error ? error.message : String(error),
          })
      },
    )
    return () => {
      active = false
    }
  }, [request, connected, task.id, commitSha, commitKey, commitRetry])
  const [branchRefresh, setBranchRefresh] = useApplicationState(0)
  const [branchDiff, setBranchDiff] = useApplicationState<{
    files: ChangedFile[]
    omitted: string[]
    base: string
    comparison?: string
  } | null>(null)
  const [branchLoading, setBranchLoading] = useApplicationState(false)
  const turns = task.turns ?? []
  const selectedTurn =
    source.kind === 'latest'
      ? turns.at(-1)
      : source.kind === 'turn'
        ? turns.find((turn) => turn.id === source.id)
        : undefined
  const sourceFiles =
    source.kind === 'commit'
      ? (commitDiff?.files ?? [])
      : source.kind === 'review'
        ? (reviewDiff?.files ?? [])
        : source.kind === 'working'
          ? task.files
          : source.kind === 'branch'
            ? (branchDiff?.files ?? [])
            : (selectedTurn?.checkpoint?.files ?? [])
  const diffFiles = useMemo(
    () =>
      checkpointFiles({
        files: sourceFiles,
        omitted:
          source.kind === 'review'
            ? (reviewDiff?.omitted ?? [])
            : source.kind === 'branch'
              ? (branchDiff?.omitted ?? [])
              : (selectedTurn?.checkpoint?.omitted ?? []),
      }).filter(
        (file) => file.path === selected || !hideWhitespaceChanges || !whitespaceOnlyFile(file),
      ),
    [
      hideWhitespaceChanges,
      selected,
      sourceFiles,
      source.kind,
      branchDiff?.omitted,
      reviewDiff?.omitted,
      selectedTurn?.checkpoint?.omitted,
    ],
  )
  const visibleFiles = useMemo(
    () => (hideTests ? diffFiles.filter((file) => pullFileKind(file) !== 'tests') : diffFiles),
    [diffFiles, hideTests],
  )
  const hasTests = diffFiles.some((file) => pullFileKind(file) === 'tests')
  const hiddenTests = diffFiles.length - visibleFiles.length
  const fingerprints = useMemo(
    () => new Map(visibleFiles.map((file) => [file.path, reviewFileFingerprint(file)])),
    [visibleFiles],
  )
  const reviewVersion = useMemo(() => JSON.stringify([...fingerprints]), [fingerprints])
  const review = useFileReview(
    {
      kind: 'task',
      taskId: task.id,
      source:
        source.kind === 'commit'
          ? 'commit'
          : source.kind === 'review'
            ? 'working'
            : source.kind === 'working' || source.kind === 'branch'
              ? source.kind
              : 'turn',
      turnId: selectedTurn?.id,
      commitSha,
    },
    reviewVersion,
    source.kind !== 'review',
  )
  const fileState = useMemo(() => {
    const lookup = createReviewFileLookup(review.progress)
    return (file: ChangedFile) =>
      lookup(file.path, file.comparisonRevision ?? fingerprints.get(file.path) ?? '')
  }, [review.progress?.files, fingerprints])
  const [related, setRelated] = useApplicationState(true)
  const files = useMemo(
    () =>
      orderReviewFiles(
        visibleFiles.map((file) => {
          const state = source.kind === 'working' ? file : fileState(file)
          return {
            ...file,
            viewed: state?.viewed ?? false,
            changedSinceViewed: state?.changedSinceViewed,
          }
        }),
        review.progress?.groups ?? [],
        related,
      ),
    [visibleFiles, fingerprints, review.progress, related, source.kind, fileState],
  )
  const file = files.find((item) => item.path === selected) ?? files[0]
  const viewedCount = useMemo(
    () => files.reduce((total, entry) => total + (entry.viewed ? 1 : 0), 0),
    [files],
  )
  const applyBulkViewed = useCallback(
    (nextViewed: boolean) => {
      if (!review.ready || editing || task.example || !files.length) return
      const snapshot = new Map<string, { fingerprint: string; viewed: boolean }>()
      let changed = 0
      for (const entry of files) {
        const mark = fileState(entry)
        if (!mark) continue
        snapshot.set(entry.path, { fingerprint: mark.fingerprint, viewed: mark.viewed })
        if (mark.viewed !== nextViewed) {
          review.setViewed(entry.path, mark.fingerprint, nextViewed)
          changed += 1
        }
      }
      if (changed > 0) {
        setViewedUndo({
          label: nextViewed ? 'Marked all viewed' : 'Reset viewed files',
          snapshot,
        })
      }
    },
    [editing, fileState, files, review, task.example],
  )
  const undoBulkViewed = useCallback(() => {
    if (!viewedUndo || !review.ready || editing || task.example) return
    for (const [path, entry] of viewedUndo.snapshot) {
      review.setViewed(path, entry.fingerprint, entry.viewed)
    }
    setViewedUndo(null)
  }, [editing, review, task.example, viewedUndo])
  const workingPreview = useWorkingChangePreview(
    connected && selectedWorkingChangeSupported && source.kind === 'working',
    task,
    file,
    request,
  )
  displayedPath.current = file?.path ?? ''
  const pendingDraft =
    source.kind === 'working' &&
    file?.diskContents !== undefined &&
    file.diskContents !== file.after
  const chooseFile = (path: string) => {
    if (!editing) {
      setSelected(path)
      setFocusedFinding(undefined)
    }
  }
  const sourceLabel =
    source.kind === 'commit'
      ? uiText('Commit {sha}', { sha: source.id.slice(0, 8) })
      : source.kind === 'review'
        ? uiText('Since last review')
        : source.kind === 'working'
          ? uiText('Working changes')
          : source.kind === 'branch'
            ? uiText('Branch diff')
            : source.kind === 'latest'
              ? uiText('Latest turn')
              : uiText('Turn {number}', {
                  number: turns.findIndex((turn) => turn.id === selectedTurn?.id) + 1,
                })
  // Kept out of sourceLabel, which also keys the file rows.
  const baseLabel =
    source.kind === 'branch' && branchDiff?.base
      ? /^[a-f0-9]{40,64}$/.test(branchDiff.base)
        ? branchDiff.base.slice(0, 8)
        : branchDiff.base.replace(/^refs\/(heads|remotes)\//, '')
      : ''
  const lazyCheckout = selectedCheckoutDiffSupported
  const refreshBranch = useCallback(async () => {
    try {
      const result = await request(
        '/api/scm/branch-changes',
        {
          repositoryId: task.repositoryId,
          taskId: task.id,
          includeWorking: true,
          metadataOnly: lazyCheckout || undefined,
        },
        responses.branchDiff,
      )
      setBranchDiff(result)
    } finally {
      setBranchLoading(false)
    }
  }, [request, task.repositoryId, task.id, branchRefresh, lazyCheckout])
  const branchError = useLiveRefresh(connected && source.kind === 'branch', refreshBranch)
  const chooseSource = (next: DiffSource) => {
    if (editing) return
    setSelected('')
    if (next.kind === 'branch') {
      setBranchRefresh((value) => value + 1)
      setBranchDiff(null)
      setBranchLoading(true)
    }
    setSource(next)
  }
  const sinceReview = async (id: string) => {
    if (editing) return
    setReviewError('')
    setRefreshBusy(true)
    try {
      const result = await request(
        '/api/review/task/changes',
        { taskId: task.id, reviewId: id },
        responses.files,
      )
      setReviewDiff({ files: result.files, omitted: [] })
      setSelected('')
      setFocusedFinding(undefined)
      setSource({ kind: 'review', id })
      setTab('diff')
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : String(error))
    } finally {
      setRefreshBusy(false)
    }
  }
  const openFinding = (finding: CodeFinding) => {
    if (editing) return
    if (!sourceFiles.some((file) => file.path === finding.path)) {
      void request(
        '/api/tasks/files/read',
        { id: task.id, path: finding.path },
        responses.projectFile,
      ).then(
        (result) => setContextPreview({ ...result, line: finding.line }),
        (error) => setReviewError(error instanceof Error ? error.message : String(error)),
      )
      return
    }
    if (source.kind !== 'branch') setSource({ kind: 'working' })
    setSelected(finding.path)
    setFocusedFinding(finding)
    setTab('findings')
  }
  useEffect(() => {
    if (initialFinding && !task.files.some((file) => file.path === initialFinding.path))
      void request(
        '/api/tasks/files/read',
        { id: task.id, path: initialFinding.path },
        responses.projectFile,
      ).then(
        (result) => setContextPreview({ ...result, line: initialFinding.line }),
        (error) => setReviewError(error instanceof Error ? error.message : String(error)),
      )
  }, [initialFinding, request, task.id])
  const stats = useMemo(() => visibleFiles.map(fileStats), [visibleFiles])
  const additions = stats.reduce((total, item) => total + item.additions, 0)
  const deletions = stats.reduce((total, item) => total + item.deletions, 0)
  const reload = () => {
    if (source.kind === 'branch') {
      setBranchRefresh((value) => value + 1)
      return
    }
    setRefreshBusy(true)
    void request(
      '/api/scm/changes',
      { repositoryId: task.repositoryId, taskId: task.id, includeFiles: false },
      responses.changesRefresh,
    )
      .catch((cause: unknown) =>
        setReviewError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setRefreshBusy(false))
  }
  const chooseCommit = ({ sha, subject }: { sha: string; subject: string }) => {
    chooseSource({ kind: 'commit', id: sha, subject })
    setTab('diff')
  }
  // The computer has no checkout for an example thread.
  const reviewToolContext = task.example
    ? undefined
    : {
        revision: codeReviewVersion,
        paths: files.map((entry) => entry.path),
        selected: file?.path ?? '',
        onOpenFile: chooseFile,
        onReference,
      }
  const latestReview = codeReview.report?.reviews[0]
  const reviewScope =
    source.kind === 'branch' || (source.kind === 'review' && latestReview?.scope === 'branch')
      ? 'branch'
      : 'working'
  const agentFindings = (className: string) => (
    <ReviewFindings
      task={task}
      className={className}
      onOpen={(finding) => {
        if (task.files.some((item) => item.path === finding.path)) chooseFile(finding.path)
      }}
    />
  )
  const canReload = source.kind === 'working' || source.kind === 'branch'
  const scopedMode = source.kind === 'working' && file ? singleDiffMode : 'all'
  const showsBlame = gitGraphSupported && blameOpen && !!file && !task.example
  const renderDiff = (file: ChangedFile) => (
    <PierreEditor
      split={split}
      key={`${task.id}:${sourceLabel}:${file.path}`}
      task={task}
      headerActionsTarget={fileBarActions}
      onEditingChange={editingChanged}
      onReference={onReference}
      readOnly={source.kind !== 'working'}
      findings={
        (source.kind === 'working' || source.kind === 'branch') && codeReview.report?.current
          ? (codeReview.report.reviews[0]?.findings.filter(
              (finding) => finding.status === 'open' || finding.status === 'addressed',
            ) ?? [])
          : []
      }
      focusedLine={focusedFinding?.path === file.path ? focusedFinding.line : undefined}
      onFixFinding={(finding) => {
        const latest = codeReview.report?.reviews[0]
        if (latest)
          void codeReview.run('fix', {
            reviewId: latest.id,
            findingIds: [finding.id],
            messageId: randomUUID(),
          })
      }}
      comments={source.kind === 'working' ? task.messages : []}
      onComment={async (body, range) => {
        const excerpt = (range.side === 'additions' ? file.after : file.before)
          .split('\n')
          .slice(range.start - 1, range.end)
          .join('\n')
        await request(
          '/api/tasks/feedback',
          {
            id: task.id,
            path: file.path,
            body,
            excerpt,
            ...range,
          },
          responses.ok,
        )
        setActionsOpen(true)
      }}
      file={file}
      onSave={(after) =>
        setWorkspace((w) =>
          updateTask(w, task.id, (t) => ({
            ...t,
            files: t.files.map((f) =>
              f.path === file.path
                ? {
                    ...f,
                    diskContents: f.diskContents ?? f.after,
                    after,
                    viewed: f.after === after && f.viewed,
                  }
                : f,
            ),
          })),
        )
      }
    />
  )
  return (
    <section
      className="@container flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      aria-label="Diff"
      onKeyDown={(event) => {
        if (editing || event.metaKey || event.ctrlKey || event.altKey) return
        const target = event.target as HTMLElement | null
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        )
          return
        if (event.key === 'j' || event.key === 'k') {
          if (!files.length) return
          const index = files.findIndex((entry) => entry.path === file?.path)
          const nextIndex =
            event.key === 'j'
              ? index < 0
                ? 0
                : Math.min(files.length - 1, index + 1)
              : index <= 0
                ? 0
                : index - 1
          const next = files[nextIndex]
          if (next && next.path !== file?.path) {
            event.preventDefault()
            chooseFile(next.path)
          }
          return
        }
        if (event.key === 'n' || event.key === 'p') {
          if (!files.length) return
          const currentIndex = files.findIndex((entry) => entry.path === file?.path)
          const step = event.key === 'n' ? 1 : -1
          for (let offset = 1; offset <= files.length; offset++) {
            const candidate =
              files[(currentIndex + step * offset + files.length * 2) % files.length]
            if (!candidate) continue
            const mark = fileState(candidate)
            if (!mark?.viewed && candidate.path !== file?.path) {
              event.preventDefault()
              chooseFile(candidate.path)
              return
            }
          }
          return
        }
        if (event.key === 'c') {
          const input = event.currentTarget.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            'input[aria-label*="Commit"], textarea[aria-label*="Commit"]',
          )
          if (input) {
            event.preventDefault()
            input.focus()
          }
          return
        }
        if (event.key === ']' || event.key === '[') {
          const hunks = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              '[data-hunk], [data-diff-hunk], .diff-hunk-header, tr[data-hunk-header]',
            ),
          )
          if (hunks.length) {
            event.preventDefault()
            const containerRect = event.currentTarget.getBoundingClientRect()
            const currentIdx = hunks.findIndex(
              (el) => el.getBoundingClientRect().top >= containerRect.top + 48,
            )
            const nextIdx =
              event.key === ']'
                ? currentIdx < 0
                  ? 0
                  : Math.min(hunks.length - 1, currentIdx + 1)
                : currentIdx <= 0
                  ? 0
                  : currentIdx - 1
            hunks[nextIdx]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
          return
        }
        if (event.key === 's' && file && connected && source.kind === 'working' && !task.example) {
          event.preventDefault()
          const actionButton = event.currentTarget.querySelector<HTMLButtonElement>(
            'button[aria-label*="Stage file"], button[aria-label*="Unstage file"]',
          )
          if (actionButton && !actionButton.disabled) {
            actionButton.click()
          } else {
            void request(
              '/api/tasks/stage',
              { id: task.id, paths: [file.path], staged: true },
              responses.ok,
            ).catch(() => {})
          }
          return
        }
        if (event.key === '?') {
          event.preventDefault()
          setShortcutsOpen((open) => !open)
          return
        }
        if (event.key === 'v' && review.ready && file && !task.example) {
          const mark = fileState(file)
          if (mark) {
            event.preventDefault()
            review.setViewed(file.path, mark.fingerprint, !mark.viewed)
          }
        }
      }}
    >
      <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-border-hairline px-3 py-1">
        <ChangesMenu
          source={source}
          label={sourceLabel}
          base={baseLabel}
          turns={turns}
          connected={connected}
          disabled={editing}
          onChoose={chooseSource}
          onOpenCommits={task.example ? undefined : () => setCommitsOpen(true)}
          onCompareWorktrees={onCompareWorktrees}
          onSinceReview={latestReview && (() => void sinceReview(latestReview.id))}
          onReload={canReload && !refreshBusy ? reload : undefined}
        />
        <LocalCommitDialog
          taskId={task.id}
          open={commitsOpen}
          onOpenChange={setCommitsOpen}
          onSelect={chooseCommit}
        />
        <span className="px-1 text-xs tabular-nums text-ink-tertiary">
          {uiText(files.length === 1 ? '{count} file' : '{count} files', { count: files.length })}
          {!files.some(
            (file) => file.preview?.kind === 'deferred' && !file.preview.savedCheckpoint,
          ) && (
            <>
              {' '}
              <span className="text-status-success">+{additions}</span>{' '}
              <span className="text-status-error">−{deletions}</span>
            </>
          )}
        </span>
        {refreshBusy && (
          <span role="status" className="text-micro text-ink-tertiary">
            {uiText('Loading…')}
          </span>
        )}
        <CodeReviewReport
          presentation="controls"
          scope={reviewScope}
          reviewer={reviewer}
          task={task}
          review={codeReview}
          tab={tab}
          onTab={(next) => {
            if (!editing) setTab(next)
          }}
          onOpen={openFinding}
          onSince={(id) => void sinceReview(id)}
          tools={reviewToolContext}
        />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="studio-tool-row inline-flex h-7 items-center px-2 text-xs font-medium text-ink-secondary transition-colors focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-ink-primary"
            aria-pressed={filesOpen}
            onClick={() => setFilesOpen((open) => !open)}
          >
            {uiText('Files')}
          </button>
          <Popover.Root open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
            <Popover.Trigger asChild>
              <IconButton
                label="Review keyboard shortcuts"
                aria-pressed={shortcutsOpen}
                className="size-7 text-ink-secondary hover:text-ink-primary"
                title="Review keyboard shortcuts (?)"
              >
                <CircleHelp size={14} />
              </IconButton>
            </Popover.Trigger>
            <Popover.Content
              align="end"
              sideOffset={6}
              className="z-50 w-64 rounded-lg border border-border-default bg-surface-l1 p-3 text-xs shadow-lg"
            >
              <p className="mb-2 font-medium text-ink-primary">Diff review shortcuts</p>
              <dl className="space-y-1.5 text-ink-secondary">
                {[
                  ['j / k', 'Next / previous file'],
                  ['n / p', 'Next / previous unviewed file'],
                  ['] / [', 'Next / previous hunk'],
                  ['v', 'Toggle current file viewed'],
                  ['s', 'Stage or unstage file'],
                  ['c', 'Focus commit message'],
                  ['?', 'Toggle this cheat sheet'],
                ].map(([keys, description]) => (
                  <div key={keys} className="flex items-center justify-between gap-2">
                    <dt>{description}</dt>
                    <dd className="shrink-0">
                      <Kbd>{keys}</Kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </Popover.Content>
          </Popover.Root>
          <ViewMenu
            options={[
              { label: uiText('Split diff'), checked: split, onChange: setSplit },
              ...(source.kind === 'working'
                ? [
                    {
                      label: uiText('Commit & comments'),
                      checked: actionsOpen,
                      onChange: setActionsOpen,
                    },
                  ]
                : []),
              ...(hasTests && !editing
                ? [
                    {
                      label: uiText('Hide test files'),
                      checked: hideTests,
                      onChange: setHideTests,
                    },
                  ]
                : []),
              ...(gitGraphSupported && !task.example
                ? [
                    {
                      label: uiText('Git history'),
                      checked: historyOpen,
                      onChange: setHistoryOpen,
                    },
                  ]
                : []),
            ]}
            fileOptions={[
              ...(gitGraphSupported && file && !task.example
                ? [{ label: uiText('Blame'), checked: blameOpen, onChange: setBlameOpen }]
                : []),
              ...(selectedWorkingChangeSupported && source.kind === 'working' && file
                ? (['staged', 'unstaged'] as const).map((mode) => ({
                    label: uiText(mode === 'staged' ? 'Staged changes' : 'Unstaged changes'),
                    checked: singleDiffMode === mode,
                    onChange: (checked: boolean) => setSingleDiffMode(checked ? mode : 'all'),
                  }))
                : []),
            ]}
          />
          {onClose && (
            <IconButton
              label="Close review pane"
              className="size-7 text-ink-secondary hover:text-ink-primary"
              onClick={onClose}
              disabled={editing}
              title={editing ? 'Save or cancel your edit before closing' : undefined}
            >
              <PanelRightClose size={14} />
            </IconButton>
          )}
        </div>
      </header>
      <div
        className={
          tab === 'findings'
            ? 'flex min-h-0 flex-1 flex-col @[700px]:flex-row'
            : 'flex min-h-0 flex-1 flex-col'
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {file && !task.example && (
            <FileCollision
              taskId={task.id}
              repositoryId={task.repositoryId}
              revision={codeReviewVersion}
              path={file.path}
            />
          )}
          <ExtensionPlacement
            placement="diff-lens"
            className="max-h-[min(12rem,30dvh)] shrink-0 overflow-y-auto overscroll-contain p-3"
          />
          {filesOpen && (
            <OrganizeReview
              onOpenFile={chooseFile}
              review={review}
              disabled={editing || !!task.example || source.kind === 'review'}
              onOrganized={() => setRelated(true)}
            />
          )}
          {files.length > 0 && !task.example && review.ready && (
            <div
              className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-hairline bg-surface-l2/40 px-3 py-1.5 text-micro text-ink-secondary"
              aria-label="Review progress"
            >
              <div className="flex items-center gap-2">
                <div
                  className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-l3"
                  role="progressbar"
                  aria-label="Viewed files progress"
                  aria-valuenow={viewedCount}
                  aria-valuemin={0}
                  aria-valuemax={files.length}
                >
                  <div
                    className={`h-full origin-left transition-transform motion-reduce:transition-none ${viewedCount === files.length ? 'bg-status-success' : 'bg-primary'}`}
                    style={{ transform: `scaleX(${viewedCount / files.length})` }}
                  />
                </div>
                <span className="tabular-nums font-medium text-ink-primary">
                  {viewedCount} / {files.length} viewed
                </span>
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1">
                {viewedUndo && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-6 gap-1 px-2 text-micro"
                    disabled={review.busy || editing}
                    onClick={undoBulkViewed}
                  >
                    <RotateCcw className="size-3" aria-hidden="true" />
                    Undo ({viewedUndo.label})
                  </Button>
                )}
                {viewedCount < files.length && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-2 text-micro text-ink-secondary hover:text-ink-primary"
                    disabled={review.busy || editing}
                    onClick={() => applyBulkViewed(true)}
                  >
                    <CheckCheck className="size-3" aria-hidden="true" />
                    Mark all viewed
                  </Button>
                )}
                {viewedCount > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
                    disabled={review.busy || editing}
                    onClick={() => applyBulkViewed(false)}
                  >
                    Reset viewed
                  </Button>
                )}
              </div>
            </div>
          )}
          <FileReviewControls
            files={files}
            selected={file?.path ?? ''}
            onSelect={chooseFile}
            onViewed={(viewed) => {
              const mark = file && fileState(file)
              if (file && mark) review.setViewed(file.path, mark.fingerprint, viewed)
            }}
            disabled={!review.ready || editing || !!task.example || !file || !fileState(file)}
            busy={review.busy}
            navigationDisabled={editing}
            error={review.error}
            onRetry={review.reload}
            actionsRef={setFileBarActions}
          />
          {fileBarActions &&
            file &&
            !task.example &&
            onReference &&
            createPortal(
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                title={uiText('Ask the agent to update this file')}
                onClick={() => onReference(`Please update \`${file.path}\`: `)}
              >
                {uiText('Ask agent')}
              </Button>,
              fileBarActions,
            )}
          {historyOpen && gitGraphSupported && !task.example && (
            <GitHistory
              repositoryId={task.repositoryId}
              taskId={task.id}
              onOpenCommit={(commit) => {
                if (editing) return
                chooseCommit(commit)
              }}
            />
          )}
          {showsBlame && (
            <FileBlame
              repositoryId={task.repositoryId}
              taskId={task.id}
              path={file.path}
              revision={codeReviewVersion}
              inWorktree={task.execution === 'worktree'}
              onOpenCommit={(commit) => {
                if (editing) return
                chooseCommit(commit)
              }}
            />
          )}
          {scopedMode !== 'all' && file && (
            <ScopedPatch
              taskId={task.id}
              path={file.path}
              mode={scopedMode}
              revision={codeReviewVersion}
            />
          )}
          {pendingDraft && file && (
            <div className="shrink-0 border-b">
              <p className="px-3 pt-2 text-xs text-muted-foreground">
                Saved draft pending. Apply it to disk or reload the file to continue.
              </p>
              <DiskActions key={`${task.id}:${file.path}`} task={task} file={file} />
            </div>
          )}
          {source.kind === 'commit' && (
            <p className="border-b px-3 py-2 text-xs text-muted-foreground">
              {source.subject} · Read-only changes against the first parent.
            </p>
          )}
          {source.kind === 'commit' && commitDiff?.error && (
            <div className="border-b px-3 py-2">
              <p role="alert" className="text-xs text-destructive">
                {commitDiff.error}
              </p>
              <Button size="sm" onClick={() => setCommitRetry((value) => value + 1)}>
                Retry commit changes
              </Button>
            </div>
          )}
          {(reviewError || branchError || workingPreview.error) && (
            <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">
              {reviewError || branchError || workingPreview.error}
            </p>
          )}
          {actionsOpen && source.kind === 'working' && (
            <div className="max-h-[34%] shrink-0 divide-y divide-border-hairline overflow-y-auto overscroll-contain border-b border-border-hairline">
              <ReviewCommentsTray task={task} className="px-3 py-1.5" />
              {batchedReviewAnnotationsSupported && (
                <div className="space-y-1 px-3 py-1.5 empty:hidden">
                  {file && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="-ml-2 h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      aria-expanded={noteFormOpen}
                      onClick={() => setNoteFormToggled(!noteFormOpen)}
                    >
                      {uiText('+ Add batched note')}
                    </Button>
                  )}
                  {file && noteFormOpen && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <Input
                        aria-label="Annotation line"
                        value={annLine}
                        onChange={(e) => setAnnLine(e.target.value)}
                        placeholder="L1-5"
                        className="h-7.5 w-16 px-2 font-mono text-xs"
                      />
                      <Input
                        aria-label="Annotation note"
                        value={annNote}
                        onChange={(e) => setAnnNote(e.target.value)}
                        placeholder={
                          file.path.toLowerCase().endsWith('.md')
                            ? 'Add Markdown spec annotation…'
                            : 'Add batched diff annotation…'
                        }
                        className="h-7.5 min-w-36 flex-1 px-2 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7.5 px-2.5 text-xs"
                        disabled={!annNote.trim()}
                        onClick={() => {
                          const m = annLine.trim().match(/^L?(\d+)(?:\s*-\s*L?(\d+))?$/i)
                          const startLine = Math.max(1, Number(m?.[1] ?? 1))
                          const endLine = Math.max(startLine, Number(m?.[2] ?? startLine))
                          const lines = (file.after ?? '').split('\n')
                          setBatchedAnnotations((prev) => [
                            ...prev,
                            {
                              id: randomUUID(),
                              targetKind: file.path.toLowerCase().endsWith('.md')
                                ? 'markdown'
                                : 'diff',
                              path: file.path,
                              baseRevision: changedFileFingerprint(file),
                              startLine,
                              endLine,
                              anchorText: lines
                                .slice(startLine - 1, endLine)
                                .join('\n')
                                .slice(0, 400),
                              note: annNote.trim(),
                              status: 'draft',
                              createdAt: new Date().toISOString(),
                            },
                          ])
                          setAnnNote('')
                        }}
                      >
                        + Tray
                      </Button>
                    </div>
                  )}
                  {(batchedAnnotations.length > 0 ||
                    showAiAttribution ||
                    diffAttributionSupported) && (
                    <ReviewAnnotationTray
                      annotations={batchedAnnotations}
                      showAiAttribution={showAiAttribution}
                      attributionSpans={attributionSpans}
                      onToggleAiAttribution={
                        diffAttributionSupported
                          ? (next) => {
                              setShowAiAttribution(next)
                              if (next && connected && file) {
                                void request(
                                  '/api/review/attribution/get',
                                  { checkoutId: task.id, filePath: file.path },
                                  Schema.Unknown,
                                )
                                  .then((res) => {
                                    const spans =
                                      (
                                        res as {
                                          attribution?: { spans?: LineAttributionSpan[] }
                                        }
                                      )?.attribution?.spans ?? []
                                    setAttributionSpans(spans)
                                  })
                                  .catch(() => {})
                              }
                            }
                          : undefined
                      }
                      onRemove={(id) =>
                        setBatchedAnnotations((prev) => prev.filter((item) => item.id !== id))
                      }
                      onClear={() => setBatchedAnnotations([])}
                      onSendBatch={(promptText) => {
                        onReference?.(promptText)
                        setBatchedAnnotations([])
                      }}
                    />
                  )}
                </div>
              )}
              {!hasFindingsTab && agentFindings('px-3 py-1.5')}
              <CommitBar task={task} revision={codeReviewVersion} onReference={onReference} />
              {file && !pendingDraft && (
                <DiskActions key={`${task.id}:${file.path}`} task={task} file={file} />
              )}
              {file && <ReviewFeedback key={file.path} task={task} file={file} />}
            </div>
          )}
          {source.kind === 'commit' && !commitDiff ? (
            <p role="status" className="p-4 text-xs text-muted-foreground">
              Loading commit changes…
            </p>
          ) : branchLoading && source.kind === 'branch' ? (
            <p role="status" className="p-4 text-xs text-muted-foreground">
              Loading branch changes…
            </p>
          ) : file ? (
            <div className="flex min-h-0 min-w-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <ErrorBoundary key={task.id + file.path}>
                  {workingPreview.loading ? (
                    <p role="status" className="p-4 text-xs text-muted-foreground">
                      Loading compact preview…
                    </p>
                  ) : file.preview ? (
                    <SavedFilePreview
                      key={`${sourceLabel}:${file.path}`}
                      file={file}
                      taskId={task.id}
                      turnId={selectedTurn?.id}
                      commitSha={commitSha}
                      branchComparison={
                        source.kind === 'branch' ? branchDiff?.comparison : undefined
                      }
                      renderCheckpointDiff={renderDiff}
                      working={source.kind === 'working'}
                      split={split}
                    />
                  ) : (
                    renderDiff(file)
                  )}
                </ErrorBoundary>
              </div>
              {filesOpen && (
                <FileTree
                  files={files}
                  stats={stats}
                  weightBy={selectedTurn ? 'lines' : 'files'}
                  selected={file.path}
                  onSelect={chooseFile}
                  groups={review.progress?.groups ?? []}
                  related={related}
                  onRelatedChange={setRelated}
                  disabled={editing}
                  byPurpose={byPurpose}
                  onByPurposeChange={
                    frontierWorkflowsSupported && !task.example ? setByPurpose : undefined
                  }
                  purposes={
                    <IntentDiffPanel
                      taskId={task.id}
                      revision={codeReviewVersion}
                      paths={files.map((entry) => entry.path)}
                      selected={file.path}
                      onOpenFile={chooseFile}
                    />
                  }
                />
              )}
            </div>
          ) : hiddenTests ? (
            <EmptyState
              icon={<FlaskConical />}
              title={uiText(
                hiddenTests === 1 ? '1 test file hidden' : '{count} test files hidden',
                { count: hiddenTests },
              )}
              description={uiText('Show test files to review these changes.')}
              action={
                <Button size="sm" variant="outline" onClick={() => setHideTests(false)}>
                  {uiText('Show test files')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<FileDiff />}
              title={branchError ? 'Diff unavailable' : 'No changed files'}
              description={
                source.kind === 'working'
                  ? 'Changes will appear here when a connected agent produces them.'
                  : source.kind === 'branch'
                    ? 'No branch or local changes since the default branch.'
                    : source.kind === 'review'
                      ? 'No file changes since this review snapshot.'
                      : source.kind === 'commit'
                        ? 'This commit has no changes against its first parent.'
                        : 'This turn has no text changes to preview.'
              }
            />
          )}
        </div>
        {tab !== 'diff' && (
          <aside
            aria-label={tab === 'findings' ? 'Findings beside diff' : 'Checks beside diff'}
            className={
              tab === 'findings'
                ? 'flex max-h-[45%] min-h-0 shrink-0 flex-col border-t border-border-hairline @[700px]:max-h-none @[700px]:w-80 @[700px]:max-w-[40%] @[700px]:border-l @[700px]:border-t-0'
                : 'flex max-h-[40%] min-h-0 shrink-0 flex-col border-t border-border-hairline'
            }
          >
            {tab === 'findings' && agentFindings('shrink-0 px-3 pt-3')}
            <CodeReviewReport
              presentation="panel"
              scope={reviewScope}
              reviewer={reviewer}
              task={task}
              review={codeReview}
              tab={tab}
              onTab={setTab}
              onOpen={openFinding}
              onSince={(id) => void sinceReview(id)}
              tools={reviewToolContext}
            />
          </aside>
        )}
      </div>
      <Dialog
        open={!!contextPreview}
        onOpenChange={(open) => {
          if (!open) setContextPreview(null)
        }}
      >
        <DialogContent className="flex max-w-3xl flex-col overflow-hidden">
          <DialogTitle>
            {contextPreview?.path}:{contextPreview?.line}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">Surrounding code · unchanged file</p>
          <pre className="min-h-0 flex-1 overflow-auto text-xs">
            {contextPreview?.contents
              .split('\n')
              .slice(Math.max(0, contextPreview.line - 11), contextPreview.line + 10)
              .map((line, index) => (
                <span
                  key={index}
                  className={
                    Math.max(0, contextPreview.line - 11) + index + 1 === contextPreview.line
                      ? 'block bg-accent'
                      : 'block'
                  }
                >
                  {Math.max(0, contextPreview.line - 11) + index + 1} {line}
                </span>
              ))}
          </pre>
        </DialogContent>
      </Dialog>
    </section>
  )
}

export function ReviewPane(props: Parameters<typeof PrimaryReviewPane>[0]) {
  const repositories = useSelectedWorkspace(
    (store: WorkspaceContextValue) => store.workspace.repositories,
  )
  const [checkoutId, setCheckoutId] = useApplicationState('')
  const [editing, setEditing] = useApplicationState(false)
  const editingChanged = useCallback(
    (value: boolean) => {
      setEditing(value)
      props.onEditingChange?.(value)
    },
    [props.onEditingChange],
  )
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {!!props.task.linkedCheckouts?.length && (
        <ChoicePicker
          aria-label="Review project checkout"
          disabled={editing}
          value={checkoutId}
          onValueChange={setCheckoutId}
        >
          <option value="">Primary checkout</option>
          {props.task.linkedCheckouts.map((link) => (
            <option key={link.id} value={link.id}>
              {repositories.find((repo) => repo.id === link.repositoryId)?.name ??
                link.repositoryId}{' '}
              · {link.branch ?? link.execution}
            </option>
          ))}
        </ChoicePicker>
      )}
      {checkoutId && props.task.linkedCheckouts?.some((link) => link.id === checkoutId) ? (
        <LinkedReview
          key={`${props.task.id}:${checkoutId}`}
          task={props.task}
          checkoutId={checkoutId}
        />
      ) : (
        <PrimaryReviewPane {...props} onEditingChange={editingChanged} />
      )}
    </div>
  )
}
