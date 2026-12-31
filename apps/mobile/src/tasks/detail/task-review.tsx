import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useWorkingChangePreview } from '@dovo/studio-core/working-change-preview'
import { useTaskReview } from '../../scm/review/use-task-review'
import { LocalCommitPicker } from './local-commit-picker'
import { CodeReviewReport, type ReviewTab } from '../../scm/review/code-review-report'
import type { CodeFinding } from '@dovo/protocol'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { pendingReviewComments } from '@dovo/protocol'
import {
  changedFileFingerprint,
  reviewFileFingerprint,
  createReviewFileLookup,
  orderReviewFiles,
  pullFileKind,
} from '@dovo/protocol'
import { useFileReview } from '../../scm/review/use-file-review'
import { MobileOrganizeReview } from '../../scm/review/organize-review'
import { Schema } from 'effect'
import { MobileFileReview } from '../../scm/review/file-review'
import {
  MobileIntentDiffPanel,
  buildMobileIntentDiffGroups,
  type MobileDiffOrderMode,
} from '../../scm/review/intent-diff-mobile'
import { MobileProofLedgerBadge } from '../../scm/review/proof-ledger-badge'
import { MobileReviewAnnotationTray } from '../../scm/review-annotation-tray'
import type { LineAttributionSpan, ReviewAnnotation } from '@dovo/protocol'
import { useConversationSelector } from '../conversation/state/provider'
import { SavedFilePreview } from '../files/saved-file-preview'
import { checkpointFiles, checkpointRestoreNotice, filePreviewLabel } from '@dovo/protocol'
import { fileStats } from '../files/stats'
import { nativeEffect, mobileWorkflow } from '../../runtime/state/native-effect'
import { useApplicationState } from '../../runtime/state/application-state'
import { Choice } from '../../ui/controls/choice'
import { useMemo, useEffect, useState, useRef } from 'react'
import { Alert, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import {
  buildSingleHunkPatch,
  createTrimmedUnifiedPatch,
  hunkStageResponseSchema,
  parseUnifiedHunks,
  responses,
  type Task,
} from '@dovo/protocol'
import { MobileHunkStageBar } from '../daily-ergonomics-mobile'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { useTheme } from '../../ui/theme'
import { useAction } from '../../ui/controls/use-action'
import { DiffView } from '../preview/diff-view'
import { PullStatus } from './pull-status'
import { CommitSection } from './commit-section'
import type { DraftPersistence } from '../../runtime/state/detail-drafts'
import { DraftStorageNotice } from '../../ui/content/draft-storage-notice'
export type FileEditDraft = { path: string; contents: string; expected: string }
export function TaskReview({
  onOpenThread,
  onFullFile,
  initialCheckpoint = '',
  initialPath = '',
  initialCheckoutId = '',
  initialLine,
  initialTab = 'diff',
  edit,
  onEditChange: setEdit,
  draftPersistence,
}: {
  onOpenThread?: (id: string) => void
  /** Offered for the file a chat link opened. */
  onFullFile?: () => void
  initialCheckpoint?: string
  initialPath?: string
  initialCheckoutId?: string
  initialLine?: number
  initialTab?: ReviewTab
  edit: FileEditDraft | null
  onEditChange: (draft: FileEditDraft | null) => void
  draftPersistence?: DraftPersistence
}) {
  const uiText = useInterfaceText()

  const { styles, colors, code, highContrast, typography } = useTheme()
  const hairline = highContrast ? 1 : 0.5

  const task = useConversationSelector((value) => value.task)
  const {
    call,
    read,
    connected,
    callEffect,
    connection,
    repositories,
    codeReviewsEnabled,
    lazyCheckout,
    selectedWorkingChangeSupported,
    batchedReviewAnnotationsSupported,
    diffAttributionSupported,
    hunkStagingSupported,
    frontierWorkflowsSupported,
  } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    call: runtime.call,
    read: runtime.read,
    connected: runtime.connected,
    callEffect: runtime.callEffect,
    connection: runtime.connection,
    repositories: runtime.snapshot?.workspace.repositories,
    codeReviewsEnabled: !!runtime.snapshot?.codeReviewsEnabled,
    lazyCheckout: runtime.snapshot?.selectedCheckoutDiffSupported === true,
    selectedWorkingChangeSupported: !!runtime.snapshot?.selectedWorkingChangeSupported,
    batchedReviewAnnotationsSupported: !!runtime.snapshot?.batchedReviewAnnotationsSupported,
    diffAttributionSupported: !!runtime.snapshot?.diffAttributionSupported,
    hunkStagingSupported: runtime.snapshot?.hunkStagingSupported === true,
    frontierWorkflowsSupported: runtime.snapshot?.frontierWorkflowsSupported === true,
  }))
  const { busy, error, act, blockingTaskId } = useAction()
  const blockingThread = useSelectedRuntime(runtimeProvider, (runtime) =>
    blockingTaskId
      ? runtime.snapshot?.workspace.tasks.find((item) => item.id === blockingTaskId)?.id
      : undefined,
  )
  const tools = useRef<SheetHandle>(null)
  const [commitPickerOpen, setCommitPickerOpen] = useState(false)
  const [checkpoint, setCheckpoint] = useApplicationState(initialCheckpoint)
  const [batchedAnnotations, setBatchedAnnotations] = useState<ReviewAnnotation[]>([])
  const [showAiAttribution, setShowAiAttribution] = useState(false)
  const [attributionSpans, setAttributionSpans] = useState<LineAttributionSpan[]>([])
  const [checkoutId, setCheckoutId] = useState(initialCheckoutId)
  const [commit, setCommit] = useState<{ sha: string; subject: string } | null>(null)
  const commitKey = JSON.stringify([
    connection?.address,
    connection?.token,
    task.id,
    checkoutId,
    commit?.sha,
  ])
  const [commitResult, setCommitResult] = useState<{
    key: string
    files: Task['files']
    error: string
  }>()
  const commitDiff = commitResult?.key === commitKey ? commitResult : undefined
  const [commitRetry, setCommitRetry] = useState(0)
  useEffect(() => {
    if (!commit || !connected) return
    let active = true
    setCommitResult(undefined)
    void read(
      '/api/tasks/commits/changes',
      { id: task.id, checkoutId: checkoutId || undefined, sha: commit.sha },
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
  }, [read, connected, task.id, checkoutId, commit, commitKey, commitRetry])
  const [requestedTab, setTab] = useState<ReviewTab>(initialTab)
  const tab = codeReviewsEnabled ? requestedTab : 'diff'
  const taskFilesVersion = useMemo(
    () => JSON.stringify(task.files.map((file) => [file.path, changedFileFingerprint(file)])),
    [task.files],
  )
  const codeReviewVersion = useMemo(
    () => JSON.stringify([task.status, taskFilesVersion]),
    [task.status, taskFilesVersion],
  )
  const codeReview = useTaskReview(task.id, codeReviewVersion, !task.example)
  const [scope, setScope] = useState<'working' | 'branch'>('working')
  const [branchDiff, setBranchDiff] = useState<typeof responses.branchDiff.Type>()
  const [branchError, setBranchError] = useState('')
  const [focusedFinding, setFocusedFinding] = useState<CodeFinding>()
  useEffect(() => {
    if (scope !== 'branch' || !connected) return
    let active = true
    setBranchError('')
    void call(
      '/api/scm/branch-changes',
      {
        repositoryId: task.repositoryId,
        taskId: task.id,
        includeWorking: true,
        metadataOnly: lazyCheckout || undefined,
      },
      responses.branchDiff,
    ).then(
      (result) => {
        if (active) setBranchDiff(result)
      },
      (error: unknown) => {
        if (active) setBranchError(error instanceof Error ? error.message : String(error))
      },
    )
    return () => {
      active = false
    }
  }, [scope, connected, call, task.id, task.repositoryId, taskFilesVersion, lazyCheckout])
  const [since, setSince] = useState<{ id: string; files: Task['files'] } | null>(null)
  const [contextPreview, setContextPreview] = useState<{
    path: string
    line: number
    contents: string
  } | null>(null)
  const [contextError, setContextError] = useState('')
  const [focusedLine, setFocusedLine] = useState(initialLine)
  const [comment, setComment] = useState<{
    line: number
    side: 'additions' | 'deletions'
    body: string
  } | null>(null)
  const selectedTurn = task.turns?.find((turn) => turn.id === checkpoint)?.checkpoint
  const restoreNotice = checkpoint && checkpointRestoreNotice(task.turns ?? [], checkpoint)
  const linkedHistory = selectedTurn?.linked?.find((item) => item.checkoutId === checkoutId)
  const history = checkoutId ? linkedHistory : selectedTurn
  const [linkedFiles, setLinkedFiles] = useState<{
    key: string
    files: Task['files']
    error: string
  } | null>(null)
  const loadKey = `${task.id}:${checkoutId}`
  useEffect(() => {
    if (!checkoutId || checkpoint || commit) return
    let active = true
    void call(
      '/api/tasks/checkouts/changes',
      { id: task.id, checkoutId, metadataOnly: lazyCheckout || undefined },
      responses.files,
    ).then(
      (result) => {
        if (active) setLinkedFiles({ key: loadKey, files: result.files, error: '' })
      },
      (error: unknown) => {
        if (active)
          setLinkedFiles({
            key: loadKey,
            files: [],
            error: error instanceof Error ? error.message : String(error),
          })
      },
    )
    return () => {
      active = false
    }
  }, [call, task.id, checkoutId, checkpoint, commit, loadKey, lazyCheckout])
  const sourceFiles = useMemo(
    () =>
      commit
        ? (commitDiff?.files ?? [])
        : since
          ? since.files
          : checkpoint
            ? history
              ? checkpointFiles(history)
              : []
            : checkoutId
              ? linkedFiles?.key === loadKey
                ? linkedFiles.files
                : []
              : scope === 'branch'
                ? (branchDiff?.files ?? [])
                : task.files,
    [
      commit,
      commitDiff,
      checkpoint,
      history,
      task.files,
      checkoutId,
      linkedFiles,
      loadKey,
      since,
      scope,
      branchDiff,
    ],
  )
  const fingerprints = useMemo(
    () => new Map(sourceFiles.map((file) => [file.path, reviewFileFingerprint(file)])),
    [sourceFiles],
  )
  const reviewVersion = useMemo(() => JSON.stringify([...fingerprints]), [fingerprints])
  const review = useFileReview(
    {
      kind: 'task',
      taskId: task.id,
      source: commit ? 'commit' : checkpoint ? 'turn' : scope,
      commitSha: commit?.sha,
      turnId: checkpoint || undefined,
      checkoutId: checkoutId || undefined,
    },
    reviewVersion,
    !since,
  )
  const fileState = useMemo(() => {
    const lookup = createReviewFileLookup(review.progress)
    return (file: Task['files'][number]) =>
      lookup(
        file.path,
        file.comparisonRevision ??
          (checkoutId && !checkpoint && !commit && lazyCheckout
            ? file.workingRevision
            : undefined) ??
          fingerprints.get(file.path) ??
          '',
      )
  }, [review.progress?.files, fingerprints, checkoutId, checkpoint, commit, lazyCheckout])
  const [related, setRelated] = useState(true),
    [toolsOpen, setToolsOpen] = useState(false),
    [wrapLines, setWrapLines] = useState(false)
  const [hideTests, setHideTests] = useState(false)
  const [diffOrderMode, setDiffOrderMode] = useState<MobileDiffOrderMode>('tree')
  const [stagedOnly, setStagedOnly] = useState(false)
  const [hunkStatus, setHunkStatus] = useState('')
  const hasTests = sourceFiles.some((file) => pullFileKind(file) === 'tests')
  const files = useMemo(
    () =>
      orderReviewFiles(
        sourceFiles
          .filter((file) => !hideTests || pullFileKind(file) !== 'tests')
          .map((file) => {
            const state =
              !commit && !checkpoint && !checkoutId && scope === 'working' ? file : fileState(file)
            return {
              ...file,
              viewed: state?.viewed ?? false,
              changedSinceViewed: state?.changedSinceViewed,
            }
          }),
        review.progress?.groups ?? [],
        related,
      ),
    [
      sourceFiles,
      fingerprints,
      fileState,
      review.progress,
      related,
      commit,
      checkpoint,
      checkoutId,
      scope,
      hideTests,
    ],
  )
  const hiddenTests = sourceFiles.length - files.length
  const stats = useMemo(
    () => new Map(sourceFiles.map((file) => [file.path, fileStats(file)])),
    [sourceFiles],
  )
  const intentDiffGroups = useMemo(
    () =>
      buildMobileIntentDiffGroups(
        files.map((item) => ({
          path: item.path,
          additions: stats.get(item.path)?.additions ?? 0,
          deletions: stats.get(item.path)?.deletions ?? 0,
        })),
      ),
    [files, stats],
  )
  const [path, setPath] = useApplicationState(edit?.path ?? initialPath)
  const file = files.find((file) => file.path === path) ?? files[0]
  const workingPreview = useWorkingChangePreview(
    connected &&
      selectedWorkingChangeSupported &&
      !edit &&
      !commit &&
      !checkpoint &&
      !checkoutId &&
      !since &&
      scope === 'working',
    task,
    file,
    call,
  )
  const patch = useMemo(
    () =>
      file && !file.preview ? createTrimmedUnifiedPatch(file.path, file.before, file.after) : '',
    [file?.path, file?.preview, file?.before, file?.after],
  )
  const canStageHunks =
    hunkStagingSupported &&
    !commit &&
    !checkpoint &&
    !checkoutId &&
    !since &&
    scope === 'working' &&
    Boolean(file && !file.preview)
  const hunks = useMemo(
    () => (canStageHunks && patch ? parseUnifiedHunks(patch) : []),
    [canStageHunks, patch],
  )
  const stageHunk = (index: number, mode: 'stage' | 'unstage') => {
    const hunk = hunks[index]
    if (!file || !hunk || !connected) return
    const hunkPatch = buildSingleHunkPatch({
      path: file.path,
      oldStart: hunk.oldStart,
      oldLines: hunk.oldLines,
      newStart: hunk.newStart,
      newLines: hunk.newLines,
      lines: hunk.lines,
    })
    act(async () => {
      const res = await call(
        mode === 'stage' ? '/api/tasks/hunk/stage' : '/api/tasks/hunk/unstage',
        { id: task.id, path: file.path, patch: hunkPatch, mode },
        hunkStageResponseSchema,
      )
      setHunkStatus(
        `${mode === 'stage' ? 'Staged' : 'Unstaged'} #${index + 1} (${res.stagedFiles} staged)`,
      )
      await refresh()
    })
  }
  const refresh = async () => {
    if (checkoutId) {
      const result = await call(
        '/api/tasks/checkouts/changes',
        { id: task.id, checkoutId, metadataOnly: lazyCheckout || undefined },
        responses.files,
      )
      setLinkedFiles({ key: loadKey, files: result.files, error: '' })
    } else if (scope === 'branch') {
      const result = await call(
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
    } else {
      await call(
        '/api/scm/changes',
        { repositoryId: task.repositoryId, taskId: task.id, includeFiles: false },
        responses.changesRefresh,
      )
    }
  }
  const openFinding = (finding: CodeFinding) => {
    setCommit(null)
    setFocusedFinding(finding)
    if (!sourceFiles.some((file) => file.path === finding.path)) {
      act(async () => {
        const result = await call(
          '/api/tasks/files/read',
          { id: task.id, path: finding.path },
          responses.projectFile,
        )
        setContextPreview({ ...result, line: finding.line })
      })
      return
    }
    setSince(null)
    setCheckpoint('')
    setCheckoutId('')
    setPath(finding.path)
    setFocusedLine(finding.line)
    setTab('diff')
  }
  useEffect(() => {
    let active = true
    setContextError('')
    if (initialPath && initialLine && !task.files.some((file) => file.path === initialPath))
      void call(
        '/api/tasks/files/read',
        { id: task.id, path: initialPath },
        responses.projectFile,
      ).then(
        (result) => {
          if (active) setContextPreview({ ...result, line: initialLine })
        },
        (error: unknown) => {
          if (active) setContextError(error instanceof Error ? error.message : String(error))
        },
      )
    return () => {
      active = false
    }
  }, [initialPath, initialLine, task.id, call])
  const sinceReview = (reviewId: string) =>
    act(async () => {
      setCommit(null)
      const result = await call(
        '/api/review/task/changes',
        { taskId: task.id, reviewId },
        responses.files,
      )
      setSince({ id: reviewId, files: result.files })
      setCheckpoint('')
      setCheckoutId('')
      setPath('')
      setFocusedLine(undefined)
      setTab('diff')
    })
  const activeDiffFilters =
    scope === 'branch' || diffOrderMode === 'intent' || (hasTests && hideTests)
  const fileSupportsWrap =
    !edit &&
    !!file &&
    (!file.preview ||
      !!file.preview.savedCheckpoint ||
      file.preview.kind === 'large' ||
      file.preview.kind === 'deferred' ||
      file.preview.kind === 'symlink')
  return (
    <View style={styles.screen}>
      <PullStatus task={task} />
      <CodeReviewReport
        task={task}
        review={codeReview}
        tab={tab}
        onTab={setTab}
        onOpen={openFinding}
        onSince={sinceReview}
        editing={!!edit}
        scope={scope}
        focusedFinding={focusedFinding}
        checksHeader={
          <MobileProofLedgerBadge
            taskId={task.id}
            commitSha={commit?.sha}
            checkoutId={checkoutId || undefined}
            isLinkedCheckout={!!checkoutId}
          />
        }
        onScope={(next) => {
          setCommit(null)
          setScope(next)
          setSince(null)
          setCheckpoint('')
          setCheckoutId('')
          setPath('')
          setFocusedLine(undefined)
          setFocusedFinding(undefined)
          setBranchDiff(undefined)
        }}
      />
      {!!branchError && (
        <Text accessibilityRole="alert" style={styles.error}>
          {branchError}
        </Text>
      )}
      <View style={tab === 'diff' ? { flex: 1, minHeight: 0 } : { display: 'none' }}>
        <View style={{ paddingHorizontal: 12, paddingTop: 2, paddingBottom: 4, gap: 6 }}>
          {!!(checkpoint ? selectedTurn?.linked?.length : task.linkedCheckouts?.length) && (
            <Choice
              label={uiText('Project checkout')}
              value={checkoutId}
              disabled={!!edit}
              items={[
                { id: '', name: uiText('Primary checkout') },
                ...((checkpoint
                  ? selectedTurn?.linked?.map((item) => ({
                      id: item.checkoutId,
                      name: `${item.repositoryName ?? item.repositoryId} · ${item.branch ?? 'Linked checkout'}`,
                    }))
                  : task.linkedCheckouts?.map((item) => ({
                      id: item.id,
                      name: `${repositories?.find((repo) => repo.id === item.repositoryId)?.name ?? item.repositoryId} · ${item.branch ?? item.execution}`,
                    }))) ?? []),
              ]}
              onChange={(id) => {
                setCommit(null)
                setSince(null)
                setCheckoutId(id)
                setPath('')
              }}
            />
          )}
          {!!checkoutId && !checkpoint && linkedFiles?.key === loadKey && !!linkedFiles.error && (
            <Text style={styles.error}>{linkedFiles.error}</Text>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Choice
                pill
                compact
                hideLabel
                label={uiText('Change history')}
                value={commit ? `commit:${commit.sha}` : since ? 'review' : checkpoint}
                disabled={!!edit}
                items={[
                  {
                    id: '',
                    name: uiText('Current changes'),
                  },
                  ...(since ? [{ id: 'review', name: uiText('Since last review') }] : []),
                  ...(commit
                    ? [
                        {
                          id: `commit:${commit.sha}`,
                          name: `Commit ${commit.sha.slice(0, 8)} · ${commit.subject}`,
                        },
                      ]
                    : []),
                  ...(task.turns ?? [])
                    .filter((turn) => turn.checkpoint)
                    .map((turn, index) => {
                      const count = turn.checkpoint ? checkpointFiles(turn.checkpoint).length : 0
                      const statusPart = turn.status === 'completed' ? '' : ` · ${turn.status}`
                      return {
                        id: turn.id,
                        name: `Turn ${index + 1}${statusPart} · ${count} ${count === 1 ? 'file' : 'files'}`,
                      }
                    }),
                ]}
                onChange={(value) => {
                  if (value === 'review' || value.startsWith('commit:')) return
                  setCommit(null)
                  setSince(null)
                  setCheckpoint(value)
                  setCheckoutId('')
                  setPath('')
                }}
              />
            </View>
            <Pressable
              testID={uiText('Refresh changes')}
              accessibilityRole="button"
              accessibilityLabel={uiText('Refresh changes')}
              accessibilityState={{
                disabled: !connected || busy || task.example || !!edit || !!checkpoint || !!commit,
              }}
              disabled={!connected || busy || task.example || !!edit || !!checkpoint || !!commit}
              hitSlop={5}
              onPress={() =>
                act(async () => {
                  if (since) {
                    const result = await call(
                      '/api/review/task/changes',
                      { taskId: task.id, reviewId: since.id },
                      responses.files,
                    )
                    setSince({ ...since, files: result.files })
                    return
                  }
                  await refresh()
                  review.reload()
                })
              }
              style={({ pressed }) => ({
                width: 34,
                height: 34,
                borderRadius: 9,
                borderWidth: hairline,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                opacity:
                  !connected || busy || task.example || !!edit || !!checkpoint || !!commit
                    ? 0.4
                    : 1,
              })}
            >
              <Icon name="refresh" size={15} color={colors.text} />
            </Pressable>
            <Pressable
              testID={uiText('More actions')}
              accessibilityRole="button"
              accessibilityLabel={uiText('More actions')}
              accessibilityState={{ disabled: !!edit, selected: activeDiffFilters }}
              disabled={!!edit}
              hitSlop={5}
              onPress={() => setToolsOpen((value) => !value)}
              style={({ pressed }) => ({
                width: 34,
                height: 34,
                borderRadius: 9,
                borderWidth: hairline,
                borderColor: activeDiffFilters ? colors.accent : colors.border,
                backgroundColor: activeDiffFilters || pressed ? colors.selection : colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: edit ? 0.4 : 1,
              })}
            >
              <Icon name="more" size={15} color={activeDiffFilters ? colors.accent : colors.text} />
            </Pressable>
            {edit && (
              <Action
                label={uiText('Cancel edit')}
                secondary
                disabled={busy}
                onPress={() => setEdit(null)}
              />
            )}
          </View>
          {activeDiffFilters && (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              {scope === 'branch' && (
                <Pressable
                  testID={uiText('Branch + local edits')}
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Branch + local edits')}
                  accessibilityState={{ disabled: !!edit, selected: true }}
                  disabled={!!edit}
                  unstable_pressDelay={0}
                  hitSlop={7}
                  onPress={() => {
                    setCommit(null)
                    setScope('working')
                    setSince(null)
                    setCheckpoint('')
                    setCheckoutId('')
                    setPath('')
                    setFocusedLine(undefined)
                    setFocusedFinding(undefined)
                    setBranchDiff(undefined)
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    minHeight: 28,
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: hairline,
                    borderColor: colors.accent,
                    backgroundColor: pressed ? colors.elevated : colors.selection,
                    alignItems: 'center',
                    gap: 4,
                    opacity: edit ? 0.45 : 1,
                  })}
                >
                  <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>
                    {uiText('Branch + local edits')}
                  </Text>
                  <Icon name="close" size={11} color={colors.muted} />
                </Pressable>
              )}
              {diffOrderMode === 'intent' && (
                <Pressable
                  testID={uiText('Group by purpose')}
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Group by purpose')}
                  accessibilityState={{ disabled: !!edit, selected: true }}
                  disabled={!!edit}
                  unstable_pressDelay={0}
                  hitSlop={7}
                  onPress={() => setDiffOrderMode('tree')}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    minHeight: 28,
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: hairline,
                    borderColor: colors.accent,
                    backgroundColor: pressed ? colors.elevated : colors.selection,
                    alignItems: 'center',
                    gap: 4,
                    opacity: edit ? 0.45 : 1,
                  })}
                >
                  <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>
                    {uiText('Group by purpose')}
                  </Text>
                  <Icon name="close" size={11} color={colors.muted} />
                </Pressable>
              )}
              {hasTests && hideTests && (
                <Pressable
                  testID={uiText('Show test files')}
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Show test files')}
                  accessibilityState={{ disabled: !!edit, selected: true }}
                  disabled={!!edit}
                  unstable_pressDelay={0}
                  hitSlop={7}
                  onPress={() => setHideTests(false)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    minHeight: 28,
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 999,
                    borderWidth: hairline,
                    borderColor: colors.accent,
                    backgroundColor: pressed ? colors.elevated : colors.selection,
                    alignItems: 'center',
                    gap: 4,
                    opacity: edit ? 0.45 : 1,
                  })}
                >
                  <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>
                    {uiText('Show test files')}
                  </Text>
                  <Icon name="close" size={11} color={colors.muted} />
                </Pressable>
              )}
            </View>
          )}
          <LocalCommitPicker
            hideTrigger
            open={commitPickerOpen}
            onOpenChange={setCommitPickerOpen}
            taskId={task.id}
            checkoutId={checkoutId || undefined}
            disabled={!!edit || !!task.example}
            onSelect={(selected) => {
              setCommit({ sha: selected.sha, subject: selected.subject })
              setScope('working')
              setSince(null)
              setCheckpoint('')
              setPath('')
              setFocusedFinding(undefined)
              setFocusedLine(undefined)
              setTab('diff')
            }}
          />
          {commit && (
            <Text style={styles.muted}>
              <InterfaceText values={{ value0: commit.subject }}>
                {'{value0} · Read-only changes against the first parent.'}
              </InterfaceText>
            </Text>
          )}
          {commit && !commitDiff && (
            <Text>
              <InterfaceText>{'Loading commit changes…'}</InterfaceText>
            </Text>
          )}
          {commitDiff?.error && commit && (
            <View>
              <Text accessibilityRole="alert" style={styles.error}>
                {commitDiff.error}
              </Text>
              <Action
                secondary
                label={uiText('Retry commit changes')}
                onPress={() => setCommitRetry((value) => value + 1)}
              />
            </View>
          )}
          {!!history?.error && <Text style={styles.error}>{history.error}</Text>}
          {toolsOpen && (
            <Sheet
              ref={tools}
              title={uiText('Change actions')}
              presentation="dialog"
              onClose={() => setToolsOpen(false)}
            >
              {since && (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'Changes since this review snapshot. Select Current changes to comment or edit.'
                    }
                  </InterfaceText>
                </Text>
              )}
              {!!checkpoint && (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {restoreNotice ||
                      'Snapshot diff for this turn. Select Current changes to edit files.'}
                  </InterfaceText>
                </Text>
              )}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {codeReviewsEnabled && (
                  <Action
                    secondary
                    label={
                      scope === 'branch' ? uiText('Local edits') : uiText('Branch + local edits')
                    }
                    disabled={!!edit || codeReview.busy}
                    onPress={() => {
                      const next = scope === 'working' ? 'branch' : 'working'
                      setCommit(null)
                      setScope(next)
                      setSince(null)
                      setCheckpoint('')
                      setCheckoutId('')
                      setPath('')
                      setFocusedLine(undefined)
                      setFocusedFinding(undefined)
                      setBranchDiff(undefined)
                      setToolsOpen(false)
                    }}
                  />
                )}
                <Action
                  secondary
                  label={uiText('Local commits')}
                  disabled={!!edit || !!task.example || !connected}
                  onPress={() => {
                    tools.current?.dismiss(() => setCommitPickerOpen(true))
                  }}
                />
                {frontierWorkflowsSupported && intentDiffGroups.length > 0 && (
                  <Action
                    secondary
                    label={uiText('Group by purpose')}
                    disabled={!!edit}
                    onPress={() => {
                      setDiffOrderMode((mode) => (mode === 'intent' ? 'tree' : 'intent'))
                      setToolsOpen(false)
                    }}
                  />
                )}
                {hasTests && (!hideTests || !!files.length) && (
                  <Action
                    secondary
                    label={uiText(hideTests ? 'Show test files' : 'Hide test files')}
                    disabled={!!edit}
                    onPress={() => {
                      setHideTests((value) => !value)
                      setToolsOpen(false)
                    }}
                  />
                )}
              </View>

              {!commit && !checkoutId && !checkpoint && <CommitSection task={task} />}
              {!codeReviewsEnabled && (
                <MobileProofLedgerBadge
                  taskId={task.id}
                  commitSha={commit?.sha}
                  checkoutId={checkoutId || undefined}
                  isLinkedCheckout={!!checkoutId}
                />
              )}
              <MobileOrganizeReview
                onOpenFile={setPath}
                review={review}
                disabled={!!edit || !!task.example || !!since}
                onOrganized={() => setRelated(true)}
              />
              <View style={styles.row}>
                {!edit && file ? (
                  <Action
                    label={uiText('Edit file')}
                    secondary
                    disabled={
                      busy ||
                      !!checkpoint ||
                      !!commit ||
                      !!checkoutId ||
                      !!file.preview ||
                      !!since ||
                      scope === 'branch'
                    }
                    onPress={() => {
                      tools.current?.dismiss(() => {
                        setPath(file.path)
                        setEdit({
                          path: file.path,
                          contents: file.after,
                          expected: file.diskContents ?? file.after,
                        })
                      })
                    }}
                  />
                ) : null}
                {file &&
                  !edit &&
                  !since &&
                  !commit &&
                  scope === 'working' &&
                  (!checkpoint || (!history?.undone && !restoreNotice)) && (
                    <Action
                      destructive={checkpoint ? false : true}
                      secondary
                      label={
                        checkpoint ? uiText('Revert this file') : uiText('Discard file changes')
                      }
                      disabled={!connected || busy || task.example || task.status === 'running'}
                      onPress={() =>
                        Alert.alert(
                          checkpoint
                            ? uiText('Revert this file?')
                            : uiText('Discard changes to this file?'),
                          checkpoint
                            ? uiText(
                                '{value0} goes back to how it was before this turn. The current file is saved first.',
                                { value0: file.path },
                              )
                            : uiText(
                                '{value0} goes back to the last commit. The current file is saved first, so this can be recovered.',
                                { value0: file.path },
                              ),
                          [
                            { text: uiText('Cancel'), style: 'cancel' },
                            {
                              text: checkpoint ? uiText('Revert') : uiText('Discard'),
                              style: 'destructive',
                              onPress: () =>
                                act(() =>
                                  callEffect(
                                    '/api/tasks/file/restore',
                                    {
                                      id: task.id,
                                      path: file.path,
                                      ...(checkpoint ? { turnId: checkpoint } : {}),
                                      checkoutId: checkoutId || undefined,
                                    },
                                    responses.ok,
                                  ),
                                ),
                            },
                          ],
                        )
                      }
                    />
                  )}
              </View>
            </Sheet>
          )}
        </View>
        {!!files.length && (
          <View
            style={{
              paddingHorizontal: 12,
              paddingBottom: 2,
            }}
          >
            {batchedReviewAnnotationsSupported &&
              (batchedAnnotations.length > 0 || showAiAttribution) && (
                <MobileReviewAnnotationTray
                  annotations={batchedAnnotations}
                  showAiAttribution={showAiAttribution}
                  attributionSpans={attributionSpans}
                  onToggleAiAttribution={
                    diffAttributionSupported
                      ? (next) => {
                          setShowAiAttribution(next)
                          if (next && connected && file) {
                            void call(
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
                  onSendBatch={() => setBatchedAnnotations([])}
                />
              )}
            <MobileIntentDiffPanel
              hideToggle
              supported={frontierWorkflowsSupported}
              mode={diffOrderMode}
              onChangeMode={setDiffOrderMode}
              groups={intentDiffGroups}
              selectedPath={file?.path ?? ''}
              onSelectFile={(nextPath) => {
                setFocusedFinding(undefined)
                setFocusedLine(undefined)
                setPath(nextPath)
              }}
            />
            <MobileFileReview
              files={files.map((file) => {
                const amounts = stats.get(file.path)
                const limited = file.preview && !file.preview.savedCheckpoint
                return {
                  path: file.path,
                  changeKind: pullFileKind(file),
                  viewed: file.viewed,
                  changedSinceViewed: file.changedSinceViewed,
                  label: limited ? filePreviewLabel(file) : undefined,
                  additions: limited ? undefined : (amounts?.additions ?? 0),
                  deletions: limited ? undefined : (amounts?.deletions ?? 0),
                }
              })}
              groups={review.progress?.groups ?? []}
              related={related}
              onRelatedChange={setRelated}
              selected={file?.path ?? ''}
              onSelect={(next) => {
                setPath(next)
                setFocusedFinding(undefined)
                setFocusedLine(undefined)
              }}
              onViewed={(viewed) => {
                const mark = file && fileState(file)
                if (file && mark) review.setViewed(file.path, mark.fingerprint, viewed)
              }}
              disabled={!review.ready || !!edit || !!task.example || !file || !fileState(file)}
              busy={review.busy}
              navigationDisabled={!!edit}
              wrapLines={fileSupportsWrap ? wrapLines : undefined}
              onWrapLinesChange={setWrapLines}
              error={review.error}
              onRetry={review.reload}
            />
          </View>
        )}
        {onFullFile && file?.path === initialPath && !edit && (
          <View style={{ alignItems: 'flex-end', paddingHorizontal: 12 }}>
            <Action secondary label={uiText('Full file')} onPress={onFullFile} />
          </View>
        )}
        {!file && !edit && hiddenTests ? (
          <View style={styles.content}>
            <Text style={styles.muted}>
              {uiText(hiddenTests === 1 ? '1 test file hidden' : '{count} test files hidden', {
                count: hiddenTests,
              })}
            </Text>
            <Action
              secondary
              label={uiText('Show test files')}
              onPress={() => setHideTests(false)}
            />
          </View>
        ) : !file && !edit ? (
          <Text style={[styles.muted, styles.content]}>
            <InterfaceText>{'No changed files.'}</InterfaceText>
          </Text>
        ) : edit ? (
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <DraftStorageNotice persistence={draftPersistence} />
            <Field
              label={edit.path}
              value={edit.contents}
              editable={!busy}
              onChangeText={(contents) =>
                setEdit({
                  ...edit,
                  contents,
                })
              }
              multiline
              autoCorrect={false}
              style={[
                styles.input,
                {
                  minHeight: 300,
                  ...(code
                    ? { color: code.colors.text, backgroundColor: code.colors.background }
                    : {}),
                  fontFamily: typography?.monospaceFontFamily,
                  textAlignVertical: 'top',
                },
              ]}
            />
            <Action
              label={uiText('Apply to disk')}
              disabled={busy || !connected || task.example}
              onPress={() =>
                act(() =>
                  mobileWorkflow(function* () {
                    yield* callEffect(
                      '/api/scm/apply',
                      {
                        repositoryId: task.repositoryId,
                        taskId: task.id,
                        path: edit.path,
                        expected: edit.expected,
                        contents: edit.contents,
                      },
                      responses.ok,
                    )
                    setEdit(null)
                    yield* nativeEffect(() => refresh())
                  }),
                )
              }
            />
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'Applies on the connected computer only if the file still matches the loaded baseline.'
                }
              </InterfaceText>
            </Text>
          </ScrollView>
        ) : workingPreview.loading ? (
          <Text accessibilityRole="progressbar" style={styles.muted}>
            <InterfaceText>{'Loading compact preview…'}</InterfaceText>
          </Text>
        ) : file?.preview ? (
          <SavedFilePreview
            key={`${checkpoint}:${checkoutId}:${file.path}`}
            file={file}
            taskId={task.id}
            turnId={checkpoint || undefined}
            commitSha={commit?.sha}
            branchComparison={
              !checkpoint && !checkoutId && !commit && !since && scope === 'branch'
                ? branchDiff?.comparison
                : undefined
            }
            working={!checkpoint && !commit && (!!checkoutId || scope === 'working')}
            checkoutId={checkoutId || undefined}
            wrapLines={fileSupportsWrap ? wrapLines : undefined}
            focusedLine={focusedLine}
          />
        ) : (
          <View style={{ flex: 1 }}>
            {hunkStagingSupported &&
              !commit &&
              !checkpoint &&
              !checkoutId &&
              !since &&
              scope === 'working' &&
              file &&
              !file.preview &&
              hunks.length > 0 && (
                <View style={{ paddingHorizontal: 12 }}>
                  <MobileHunkStageBar
                    supported
                    hunkCount={hunks.length}
                    stagedOnly={stagedOnly}
                    onToggleStagedOnly={setStagedOnly}
                    onStageHunk={(idx) => stageHunk(idx, 'stage')}
                    onUnstageHunk={(idx) => stageHunk(idx, 'unstage')}
                  />
                  {!!hunkStatus && (
                    <Text style={[styles.muted, { fontSize: 12, paddingBottom: 4 }]}>
                      {hunkStatus}
                    </Text>
                  )}
                </View>
              )}
            <DiffView
              key={`${commit?.sha ?? ''}:${checkpoint}:${checkoutId}:${file?.path}:${since?.id ?? ''}`}
              patch={patch}
              wrapLines={wrapLines}
              path={file?.path}
              before={file?.before}
              after={file?.after}
              focusedLine={focusedLine}
              onLinePress={
                !commit && !checkpoint && !checkoutId && !since && scope === 'working'
                  ? (line, side) => {
                      setFocusedLine(line)
                      setComment({ line, side, body: '' })
                    }
                  : undefined
              }
              annotations={
                file && !commit && !checkpoint && !since && !checkoutId && scope === 'working'
                  ? pendingReviewComments(task)
                      .filter(
                        (message) =>
                          message.file === file.path &&
                          message.diffComment &&
                          (message.diffComment.side === 'additions' ? file.after : file.before)
                            .split('\n')
                            .slice(message.diffComment.start - 1, message.diffComment.end)
                            .join('\n') === message.diffComment.excerpt,
                      )
                      .flatMap((message) =>
                        message.diffComment
                          ? [
                              {
                                line: message.diffComment.start,
                                side: message.diffComment.side,
                                text: message.diffComment.body,
                              },
                            ]
                          : [],
                      )
                  : []
              }
            />
          </View>
        )}
      </View>
      {contextPreview && (
        <Sheet
          title={`${contextPreview.path}:${contextPreview.line}`}
          onClose={() => setContextPreview(null)}
        >
          <View style={{ gap: 8 }}>
            <Text style={styles.muted}>
              <InterfaceText>{'Surrounding code · unchanged file'}</InterfaceText>
            </Text>
            <Text selectable style={[styles.text, { fontFamily: typography?.monospaceFontFamily }]}>
              {contextPreview.contents
                .split('\n')
                .slice(Math.max(0, contextPreview.line - 11), contextPreview.line + 10)
                .map(
                  (line, index) => `${Math.max(0, contextPreview.line - 11) + index + 1}  ${line}`,
                )
                .join('\n')}
            </Text>
          </View>
        </Sheet>
      )}
      {comment && file && (
        <Sheet
          title={uiText('Comment on {value0}:{value1}', {
            value0: file.path,
            value1: comment.line,
          })}
          onClose={() => setComment(null)}
        >
          <View style={{ gap: 12 }}>
            <Field
              label={uiText('Review comment')}
              multiline
              value={comment.body}
              onChangeText={(body) => setComment({ ...comment, body })}
            />
            <Action
              label={uiText('Add comment to thread')}
              disabled={!connected || busy || !comment.body.trim()}
              onPress={() =>
                act(async () => {
                  const contents = comment.side === 'additions' ? file.after : file.before
                  await call(
                    '/api/tasks/feedback',
                    {
                      id: task.id,
                      path: file.path,
                      body: comment.body,
                      side: comment.side,
                      start: comment.line,
                      end: comment.line,
                      excerpt: contents.split('\n')[comment.line - 1] ?? '',
                    },
                    responses.ok,
                  )
                  setComment(null)
                })
              }
            />
          </View>
        </Sheet>
      )}
      {!!contextError && <Text style={styles.error}>{contextError}</Text>}
      {!!workingPreview.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {workingPreview.error}
        </Text>
      )}
      {!!error && blockingThread && onOpenThread && (
        <Action
          secondary
          label={uiText('Open thread')}
          onPress={() => onOpenThread(blockingThread)}
        />
      )}
      {!!error && (
        <Text
          style={[
            styles.error,
            {
              padding: 16,
            },
          ]}
        >
          {error}
        </Text>
      )}
    </View>
  )
}
