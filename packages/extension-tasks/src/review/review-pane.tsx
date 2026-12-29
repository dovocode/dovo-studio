import { useTaskReview } from './use-task-review'
import { LocalCommitPicker } from './local-commit-picker'
import { CodeReviewReport, type ReviewTab } from './code-review-report'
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
import { FileCollision, ReviewToolsMenu } from './tools/review-tools'
import { ExtensionPlacement } from '../studio-extensions/placement'
import { ChoicePicker } from '@dovo/studio-ui'
import { SavedFilePreview } from '../files/saved-file-preview'
import { useWorkingChangePreview } from '@dovo/studio-core/working-change-preview'
import { randomUUID, checkpointFiles } from '@dovo/protocol'
import { fileStats } from '../files/presentation'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useMemo, useRef, useEffect, useState } from 'react'
import { useLiveRefresh } from '../detail/live-refresh'
import { DiskActions } from './disk-actions'
import {
  FileDiff,
  FlaskConical,
  Check,
  ChevronDown,
  ChevronRight,
  FolderTree,
  ListTree,
  PanelRightClose,
  RefreshCw,
  SlidersHorizontal,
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
  DropdownMenu,
  EmptyState,
  IconButton,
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
import { GitBlameView, GitGraphView } from '../files/git-graph-view'
import type {
  GitBlameResponse,
  GitGraphResponse,
  LineAttributionSpan,
  ReviewAnnotation,
  SingleFileDiffMode,
} from '@dovo/protocol'
type DiffSource =
  | { kind: 'working' | 'branch' | 'latest' }
  | { kind: 'turn' | 'review'; id: string }
  | { kind: 'commit'; id: string; subject: string }
const selectPrimaryReviewWorkspace = (store: WorkspaceContextValue) => ({
  setWorkspace: store.setWorkspace,
  request: store.request,
  connected: store.connected,
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
  codeReviewsEnabled: Boolean(store.snapshot?.codeReviewsEnabled),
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
}) {
  const { hideWhitespaceChanges } = useAppPreferences()
  const uiText = useInterfaceText()
  const [hideTests, setHideTests] = useApplicationState(false)
  const [byIntent, setByIntent] = useApplicationState(false)
  const {
    setWorkspace,
    request,
    connected,
    activeRuntimeId,
    connection,
    codeReviewsEnabled,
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
  const tab = codeReviewsEnabled ? requestedTab : 'diff'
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
  const [singleDiffMode, setSingleDiffMode] = useApplicationState<SingleFileDiffMode>('all')
  const [scopedDiffPatch, setScopedDiffPatch] = useApplicationState<{
    mode: 'staged' | 'unstaged'
    path: string
    patch: string
    empty: boolean
  } | null>(null)
  const [gitInsightsOpen, setGitInsightsOpen] = useApplicationState(false)
  const [gitGraphData, setGitGraphData] = useApplicationState<GitGraphResponse | undefined>(
    undefined,
  )
  const [gitBlameData, setGitBlameData] = useApplicationState<GitBlameResponse | undefined>(
    undefined,
  )
  const [actionsOpen, setActionsOpen] = useApplicationState(
    () => reviewFindings(task).length > 0 || pendingReviewComments(task).length > 0,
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
      ? `Commit ${source.id.slice(0, 8)}`
      : source.kind === 'review'
        ? 'Since last review'
        : source.kind === 'working'
          ? 'Working tree'
          : source.kind === 'branch'
            ? 'Branch + local edits'
            : source.kind === 'latest'
              ? 'Latest turn'
              : `Turn ${turns.findIndex((turn) => turn.id === (source.kind === 'turn' ? source.id : '')) + 1}`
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
  const renderDiff = (file: ChangedFile) => (
    <PierreEditor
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
        if (event.key === 'v' && review.ready && file && !task.example) {
          const mark = fileState(file)
          if (mark) {
            event.preventDefault()
            review.setViewed(file.path, mark.fingerprint, !mark.viewed)
          }
        }
      }}
    >
      <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-l2/20 px-3 py-1.5">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
              disabled={editing}
              aria-label={`Diff source: ${sourceLabel}${baseLabel ? ` since ${baseLabel}` : ''}`}
            >
              {sourceLabel}
              {baseLabel && (
                <span className="max-w-40 truncate text-ink-tertiary">since {baseLabel}</span>
              )}{' '}
              <ChevronDown className="size-3.5 text-ink-tertiary" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="start"
            sideOffset={6}
            className="studio-menu-surface z-50 min-w-52 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5 text-xs"
          >
            <DropdownMenu.Item
              className="flex cursor-default items-center rounded-[var(--radius-sm)] px-2.5 py-2 outline-none focus:bg-control-hover"
              onSelect={() => chooseSource({ kind: 'working' })}
            >
              Working tree {source.kind === 'working' && <Check className="ml-auto size-3.5" />}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="flex cursor-default items-center rounded-[var(--radius-sm)] px-2.5 py-2 outline-none focus:bg-control-hover data-[disabled]:opacity-50"
              disabled={!connected}
              title="All changes since this thread's base branch, including local edits"
              onSelect={() => chooseSource({ kind: 'branch' })}
            >
              Branch + local edits{' '}
              {source.kind === 'branch' && <Check className="ml-auto size-3.5" />}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="flex cursor-default items-center rounded-[var(--radius-sm)] px-2.5 py-2 outline-none focus:bg-control-hover data-[disabled]:opacity-50"
              disabled={!turns.length}
              onSelect={() => chooseSource({ kind: 'latest' })}
            >
              Latest turn {source.kind === 'latest' && <Check className="ml-auto size-3.5" />}
            </DropdownMenu.Item>
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger
                className="flex cursor-default items-center rounded-[var(--radius-sm)] px-2.5 py-2 outline-none focus:bg-control-hover data-[disabled]:opacity-50"
                disabled={!turns.length}
              >
                Turn <ChevronRight className="ml-auto size-3.5" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent
                sideOffset={4}
                className="studio-menu-surface z-50 max-h-72 min-w-40 overflow-y-auto rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5 text-xs"
              >
                {[...turns].reverse().map((turn) => (
                  <DropdownMenu.Item
                    key={turn.id}
                    className="flex cursor-default items-center gap-3 rounded-[var(--radius-sm)] px-2.5 py-2 outline-none focus:bg-control-hover"
                    onSelect={() => chooseSource({ kind: 'turn', id: turn.id })}
                  >
                    Turn {turns.indexOf(turn) + 1}
                    <span className="ml-auto text-ink-tertiary">
                      {new Date(turn.finishedAt ?? turn.startedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {source.kind === 'turn' && source.id === turn.id && (
                      <Check className="size-3.5" />
                    )}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.SubContent>
            </DropdownMenu.Sub>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        <LocalCommitPicker
          taskId={task.id}
          disabled={editing || !!task.example}
          onSelect={(commit) => {
            chooseSource({ kind: 'commit', id: commit.sha, subject: commit.subject })
            setTab('diff')
          }}
        />
        <span className="px-1 text-xs tabular-nums text-ink-tertiary">
          {files.length} {files.length === 1 ? 'file' : 'files'}
        </span>
        {!files.some(
          (file) => file.preview?.kind === 'deferred' && !file.preview.savedCheckpoint,
        ) && (
          <span className="hidden text-xs tabular-nums sm:inline">
            <span className="text-status-success">+{additions}</span>{' '}
            <span className="text-status-error">−{deletions}</span>
          </span>
        )}
        {hasTests && (!hideTests || !!visibleFiles.length) && (
          <IconButton
            label={uiText(hideTests ? 'Show test files' : 'Hide test files')}
            className={`size-7 ${hideTests ? 'bg-surface-selection text-ink-primary' : 'text-ink-secondary hover:text-ink-primary'}`}
            aria-pressed={hideTests}
            disabled={editing}
            onClick={() => setHideTests((value) => !value)}
          >
            <FlaskConical size={14} />
          </IconButton>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton
            label="Reload disk changes"
            className="size-7 text-ink-secondary hover:text-ink-primary"
            disabled={
              !connected ||
              editing ||
              refreshBusy ||
              (source.kind !== 'working' && source.kind !== 'branch')
            }
            onClick={() => {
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
            }}
          >
            <RefreshCw size={14} className={refreshBusy ? 'animate-spin' : undefined} />
          </IconButton>
          {file && onReference && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
              title="Ask the agent to update this file"
              onClick={() => onReference(`Please update \`${file.path}\`: `)}
            >
              {uiText('Ask agent')}
            </Button>
          )}
          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border-hairline" />
          {!task.example && (
            <>
              <IconButton
                label={uiText(byIntent ? 'Hide changes by intent' : 'Show changes by intent')}
                className={`size-7 ${byIntent ? 'bg-surface-selection text-ink-primary' : 'text-ink-secondary hover:text-ink-primary'}`}
                aria-pressed={byIntent}
                onClick={() => setByIntent((open) => !open)}
              >
                <ListTree size={14} />
              </IconButton>
              <ReviewToolsMenu
                taskId={task.id}
                revision={codeReviewVersion}
                paths={files.map((entry) => entry.path)}
                selected={file?.path ?? ''}
                disabled={editing}
                onOpenFile={chooseFile}
                onReference={onReference}
              />
            </>
          )}
          <IconButton
            label={actionsOpen ? 'Hide diff actions' : 'Show diff actions'}
            className={`size-7 ${actionsOpen ? 'bg-surface-selection text-ink-primary' : 'text-ink-secondary hover:text-ink-primary'}`}
            aria-pressed={actionsOpen}
            onClick={() => setActionsOpen((open) => !open)}
          >
            <SlidersHorizontal size={14} />
          </IconButton>
          <IconButton
            label={filesOpen ? 'Hide change map' : 'Show change map'}
            className={`size-7 ${filesOpen ? 'bg-surface-selection text-ink-primary' : 'text-ink-secondary hover:text-ink-primary'}`}
            aria-pressed={filesOpen}
            onClick={() => setFilesOpen((open) => !open)}
          >
            <FolderTree size={14} />
          </IconButton>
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
      <CodeReviewReport
        presentation="controls"
        scope={
          source.kind === 'branch' ||
          (source.kind === 'review' && codeReview.report?.reviews[0]?.scope === 'branch')
            ? 'branch'
            : 'working'
        }
        task={task}
        review={codeReview}
        tab={tab}
        onTab={(next) => {
          if (!editing) setTab(next)
        }}
        onOpen={openFinding}
        onSince={(id) => void sinceReview(id)}
      />
      <div
        className={
          tab === 'findings'
            ? 'flex min-h-0 flex-1 flex-col @[700px]:flex-row'
            : 'flex min-h-0 flex-1 flex-col'
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {byIntent && !task.example && (
            <IntentDiffPanel
              taskId={task.id}
              revision={codeReviewVersion}
              paths={files.map((entry) => entry.path)}
              selected={file?.path ?? ''}
              onOpenFile={chooseFile}
            />
          )}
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
            className="max-h-48 shrink-0 overflow-y-auto p-3"
          />
          {filesOpen && (
            <OrganizeReview
              onOpenFile={chooseFile}
              review={review}
              disabled={editing || !!task.example || source.kind === 'review'}
              onOrganized={() => setRelated(true)}
            />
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
          {source.kind === 'working' &&
            file &&
            (selectedWorkingChangeSupported || gitGraphSupported) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/15 px-3 py-1 text-micro">
                {selectedWorkingChangeSupported && (
                  <div
                    role="group"
                    aria-label="Single-file diff scope"
                    className="inline-flex gap-1"
                  >
                    {(['all', 'unstaged', 'staged'] as const).map((mode) => (
                      <Button
                        key={mode}
                        type="button"
                        size="sm"
                        variant={singleDiffMode === mode ? 'secondary' : 'ghost'}
                        className="h-6 px-2 text-micro capitalize"
                        onClick={() => {
                          setSingleDiffMode(mode)
                          if (mode === 'all') {
                            setScopedDiffPatch(null)
                            return
                          }
                          if (connected) {
                            void request(
                              '/api/scm/file-preview',
                              {
                                taskId: task.id,
                                path: file.path,
                                comparison: mode,
                                patchOnly: true,
                              },
                              Schema.Unknown,
                            )
                              .then((res) => {
                                const data = res as { patch?: string }
                                const patch = typeof data?.patch === 'string' ? data.patch : ''
                                setScopedDiffPatch({
                                  mode,
                                  path: file.path,
                                  patch,
                                  empty: patch.trim().length === 0,
                                })
                              })
                              .catch(() =>
                                setScopedDiffPatch({
                                  mode,
                                  path: file.path,
                                  patch: '',
                                  empty: true,
                                }),
                              )
                          }
                        }}
                      >
                        {mode === 'all' ? 'Uncommitted' : mode}
                      </Button>
                    ))}
                  </div>
                )}
                {gitGraphSupported && (
                  <Button
                    type="button"
                    size="sm"
                    variant={gitInsightsOpen ? 'secondary' : 'ghost'}
                    className="h-6 px-2 text-micro"
                    onClick={() => {
                      const next = !gitInsightsOpen
                      setGitInsightsOpen(next)
                      if (next && connected && task.repositoryId) {
                        void request(
                          '/api/scm/git-graph',
                          {
                            repositoryId: task.repositoryId,
                            limit: 25,
                          },
                          Schema.Unknown,
                        )
                          .then((res) => setGitGraphData(res as GitGraphResponse))
                          .catch(() => {})
                        void request(
                          '/api/scm/git-blame',
                          {
                            repositoryId: task.repositoryId,
                            path: file.path,
                          },
                          Schema.Unknown,
                        )
                          .then((res) => setGitBlameData(res as GitBlameResponse))
                          .catch(() => {})
                      }
                    }}
                  >
                    Graph &amp; Blame
                  </Button>
                )}
              </div>
            )}
          {singleDiffMode !== 'all' &&
            scopedDiffPatch &&
            file &&
            scopedDiffPatch.path === file.path && (
              <div
                aria-label={`${scopedDiffPatch.mode} diff preview`}
                className="max-h-72 shrink-0 overflow-auto border-b bg-muted/10 p-2 font-mono text-micro"
              >
                {scopedDiffPatch.empty ? (
                  <p className="font-sans text-xs text-muted-foreground">
                    No {scopedDiffPatch.mode} changes in {file.path}.
                  </p>
                ) : (
                  <pre className="whitespace-pre-wrap break-all">{scopedDiffPatch.patch}</pre>
                )}
              </div>
            )}
          {gitInsightsOpen && gitGraphSupported && (
            <div className="max-h-64 shrink-0 space-y-2 overflow-y-auto border-b p-2">
              <GitGraphView graph={gitGraphData} />
              <GitBlameView blame={gitBlameData} />
            </div>
          )}
          {pendingDraft && file && (
            <div className="shrink-0 border-b">
              <p className="px-3 pt-2 text-xs text-muted-foreground">
                Saved draft pending. Apply it to disk or reload the file to continue.
              </p>
              <DiskActions task={task} file={file} />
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
            <div className="max-h-[34%] shrink-0 overflow-y-auto border-b bg-muted/10">
              <ReviewCommentsTray task={task} className="p-1.5" />
              {batchedReviewAnnotationsSupported && (
                <div className="space-y-1.5 p-1.5">
                  {file && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <input
                        aria-label="Annotation line"
                        value={annLine}
                        onChange={(e) => setAnnLine(e.target.value)}
                        placeholder="L1-5"
                        className="h-7 w-16 rounded border border-input bg-background px-1.5 font-mono text-xs"
                      />
                      <input
                        aria-label="Annotation note"
                        value={annNote}
                        onChange={(e) => setAnnNote(e.target.value)}
                        placeholder={
                          file.path.toLowerCase().endsWith('.md')
                            ? 'Add Markdown spec annotation…'
                            : 'Add batched diff annotation…'
                        }
                        className="h-7 min-w-36 flex-1 rounded border border-input bg-background px-2 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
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
              <ReviewFindings
                task={task}
                className="p-1.5"
                onOpen={(finding) => {
                  if (task.files.some((item) => item.path === finding.path))
                    chooseFile(finding.path)
                }}
              />
              <CommitBar task={task} />
              {file && !pendingDraft && <DiskActions task={task} file={file} />}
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
            aria-label={tab === 'findings' ? 'Findings beside diff' : 'Verification beside diff'}
            className={
              tab === 'findings'
                ? 'flex max-h-[45%] min-h-0 shrink-0 flex-col border-t @[700px]:max-h-none @[700px]:w-80 @[700px]:max-w-[40%] @[700px]:border-l @[700px]:border-t-0'
                : 'flex max-h-[40%] min-h-0 shrink-0 flex-col border-t'
            }
          >
            <CodeReviewReport
              presentation="panel"
              task={task}
              review={codeReview}
              tab={tab}
              onTab={setTab}
              onOpen={openFinding}
              onSince={(id) => void sinceReview(id)}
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
        <DialogContent className="max-w-3xl">
          <DialogTitle>
            {contextPreview?.path}:{contextPreview?.line}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">Surrounding code · unchanged file</p>
          <pre className="max-h-[60vh] overflow-auto text-xs">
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
