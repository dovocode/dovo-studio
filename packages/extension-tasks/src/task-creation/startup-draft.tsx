import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { WorkspaceControls } from '../chat/composer/composer-workspace'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Schema } from 'effect'
import { ChevronRight } from 'lucide-react'
import {
  createTask,
  defaultTaskProjectSelection,
  recoverStartupComposer,
  resolveTaskDefaults,
  responses,
  TemporaryTaskWorkspace,
  useStudioHost,
  useWorkspace,
  type Task,
} from '@dovo/studio-core'
import { Button, ErrorBoundary, useHarnessAvailability } from '@dovo/studio-ui'
import { ComposerWorkspace } from '../chat/composer/composer-workspace'
import { Composer } from '../chat/composer/composer'
import type { SelectRemoteProject } from '../chat/composer/composer-project'
import { StartupShelf } from './startup-shelf'
import { TaskEmptyState } from './task-empty-state'
import { WorkHomeDesk } from './work-home-desk'
import { consumeArmedStartupCaptain, setCaptainDraft } from '../captains/captain-draft'
import { buildWorkHomeStarters } from '@dovo/studio-core/work-home'
import type { TaskSource } from '../list/task-collection'
import type { Repository } from '@dovo/studio-core'
import {
  containerSandboxEnabled,
  mutableArray,
  mutableStruct,
  nextThreadDraft,
  randomUUID,
  taskContainerSandbox,
  taskMachineDraft,
} from '@dovo/protocol'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const discoveredReposResponseSchema = mutableStruct({
  candidates: mutableArray(
    mutableStruct({
      name: Schema.String,
      path: Schema.String,
      hasOrca: Schema.Boolean,
      hasConductor: Schema.Boolean,
    }),
  ),
})

const QUICK_START_DISMISSED_KEY = 'dovo:quick-start-dismissed'
const QUICK_START_CLI_COMMANDS = [
  {
    id: 'claude',
    name: 'Claude Code',
    label: 'Claude Code',
    command: 'npm install -g @anthropic-ai/claude-code && claude',
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    label: 'Codex CLI',
    command: 'npm install -g @openai/codex && codex login',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    label: 'OpenCode',
    command: 'npm install -g opencode-ai && opencode',
  },
] as const
const SCRATCH_SANDBOX_PROMPT =
  'Create a small self-contained interactive demo (HTML/JS or TypeScript) in this scratch workspace so I can try Dovo Studio threads, diffs, and preview.'
type StarterInsert = { id: string; text: string; replaceKey?: string }

/** What Start Thread adds to a conversation until its first message is sent. */
export type StartupLaunch = {
  content: ReactNode
  insert: StarterInsert | null
  onInsertApplied: () => void
}

export function StartupDraft({
  onProject,
  onCommit,
  onBrowse,
  onDraftChange,
  onBackgroundStarted,
  onStartRace,
  onOpenThread,
  onReviewThread,
  onSplitThread,
  restoredDraft,
  renderThread,
}: {
  onProject: () => void
  onCommit: (task: Task) => void
  onBrowse?: () => void
  onDraftChange?: (task: Task | null, runtimeId: string | null) => void
  onBackgroundStarted?: () => void
  onStartRace?: (initialPrompt?: string, initialRepositoryId?: string) => void
  onOpenThread?: (runtimeId: string, taskId: string, isBot?: boolean) => void
  onReviewThread?: (runtimeId: string, taskId: string) => void
  onSplitThread?: (runtimeId: string, taskId: string) => void
  restoredDraft?: { runtimeId: string | null; taskId: string; repositoryId: string } | null
  renderThread?: (
    task: Task,
    workspaceControls: WorkspaceControls | undefined,
    temporary: boolean,
    onSelectRemote?: SelectRemoteProject,
    onStartBackground?: (task: Task) => void,
    launch?: StartupLaunch,
  ) => ReactNode
}) {
  const uiText = useInterfaceText()

  const store = useWorkspace()
  const [selection, setSelection] = useState<{
    runtimeId: string | null
    repositoryId: string
    autoProject?: boolean
    autoProjectExecution?: Task['autoProjectExecution']
    modelSelection?: Task['modelSelection']
    modelSelectionDifficulty?: Task['modelSelectionDifficulty']
    task?: Task
  } | null>(null)
  const [committedTask, setCommittedTask] = useState<Task | null>(null)
  const repositoryIds = JSON.stringify(store.workspace.repositories.map((item) => item.id))
  const recovery = useMemo(() => {
    try {
      return recoverStartupComposer(store.connection, store.activeRuntimeId, store.workspace)
    } catch {
      return undefined
    }
  }, [store.activeRuntimeId, store.connection?.token, repositoryIds])
  const matchingRestoredDraft =
    restoredDraft && restoredDraft.runtimeId === store.activeRuntimeId ? restoredDraft : null
  const selectedRepositoryId =
    selection?.runtimeId === store.activeRuntimeId
      ? selection.repositoryId
      : (matchingRestoredDraft?.repositoryId ?? recovery?.repositoryId)
  const repository = store.workspace.repositories.find((item) =>
    selectedRepositoryId ? item.id === selectedRepositoryId : item.kind === 'scratch',
  )
  const autoProject =
    selection?.runtimeId === store.activeRuntimeId
      ? selection.autoProject
      : defaultTaskProjectSelection(store.snapshot, repository).autoProject
  const restoredTaskId =
    matchingRestoredDraft && matchingRestoredDraft.repositoryId === repository?.id
      ? matchingRestoredDraft.taskId
      : recovery && recovery.repositoryId === repository?.id
        ? recovery.taskId
        : undefined
  const initialTask = useMemo(
    () => ({
      ...createTask({
        title: uiText('New thread'),
        objective: '',
        agentId: '',
        ...resolveTaskDefaults(store.snapshot?.defaults, repository),
        repositoryId: repository?.id ?? '',
        autoProject,
        autoProjectExecution: selection?.autoProjectExecution,
        modelSelectionDifficulty: selection?.modelSelectionDifficulty,
        ...(autoProject
          ? {
              modelSelection:
                selection?.modelSelection ?? store.snapshot?.autoProjectModelSelection ?? 'inherit',
            }
          : selection?.modelSelection
            ? { modelSelection: selection.modelSelection }
            : {}),
      }),
      ...(restoredTaskId ? { id: restoredTaskId } : {}),
      harnessCustomized: selection?.modelSelection ? true : undefined,
    }),
    [store.activeRuntimeId, repository?.id, store.connection?.token, restoredTaskId],
  )
  // Once saved, repository updates must not create a replacement task/provider.
  const task =
    committedTask ??
    (selection?.runtimeId === store.activeRuntimeId ? selection.task : undefined) ??
    initialTask
  useLayoutEffect(() => {
    const armed = consumeArmedStartupCaptain()
    if (armed) setCaptainDraft(task.id, { ...armed, enabled: true })
  }, [task.id])
  const owner = useRef<{ taskId: string; runtimeId: string | null } | null>(null)
  useLayoutEffect(() => {
    const current = { taskId: task.id, runtimeId: store.activeRuntimeId }
    owner.current = current
    return () => {
      if (owner.current === current) owner.current = null
    }
  }, [task.id, store.activeRuntimeId])
  if (!repository && !committedTask)
    return (
      <div className="flex h-full items-center justify-center">
        <Button onClick={onProject}>Choose a project</Button>
      </div>
    )
  return (
    <TemporaryTaskWorkspace
      key={`${store.activeRuntimeId}:${task.id}`}
      task={task}
      onCommit={(task) => {
        setCommittedTask(task)
        onCommit(task)
      }}
    >
      <StartupComposer
        taskId={task.id}
        onBrowse={onBrowse}
        onProject={onProject}
        onDraftChange={onDraftChange}
        onStartRace={onStartRace}
        onOpenThread={onOpenThread}
        onReviewThread={onReviewThread}
        onSplitThread={onSplitThread}
        onSelectLocalRepository={(repositoryId) =>
          setSelection({
            runtimeId: store.activeRuntimeId,
            repositoryId,
          })
        }
        renderThread={renderThread}
        onStartBackground={(source) => {
          if (
            owner.current?.taskId !== source.id ||
            owner.current.runtimeId !== store.activeRuntimeId
          )
            return
          const next = nextThreadDraft(source)
          setSelection({
            runtimeId: store.activeRuntimeId,
            repositoryId: next.repositoryId,
            task: next,
          })
          setCommittedTask(null)
          onBackgroundStarted?.()
        }}
        temporary={!committedTask}
        onSelectRemote={async (
          source,
          target,
          autoProject,
          autoProjectExecution,
          modelSelection,
          modelSelectionDifficulty,
          sourceTask,
        ) => {
          setSelection({
            runtimeId: source.runtimeId,
            repositoryId: target.id,
            autoProject,
            autoProjectExecution,
            modelSelection,
            modelSelectionDifficulty,
            task: taskMachineDraft(
              { ...(sourceTask ?? task), autoProject, autoProjectExecution },
              target,
              source.snapshot?.defaults,
              store.workspace.agents,
            ),
          })
          await store.switchRuntime(source.runtimeId ?? '')
        }}
      />
    </TemporaryTaskWorkspace>
  )
}

function StartupComposer({
  taskId,
  onBrowse,
  onProject,
  onSelectLocalRepository,
  onSelectRemote,
  onDraftChange,
  onStartRace,
  onOpenThread,
  onReviewThread,
  onSplitThread,
  renderThread,
  temporary,
  onStartBackground,
}: {
  taskId: string
  temporary: boolean
  renderThread?: (
    task: Task,
    workspaceControls: WorkspaceControls | undefined,
    temporary: boolean,
    onSelectRemote?: SelectRemoteProject,
    onStartBackground?: (task: Task) => void,
    launch?: StartupLaunch,
  ) => ReactNode
  onDraftChange?: (task: Task | null, runtimeId: string | null) => void
  onStartRace?: (initialPrompt?: string, initialRepositoryId?: string) => void
  onOpenThread?: (runtimeId: string, taskId: string, isBot?: boolean) => void
  onReviewThread?: (runtimeId: string, taskId: string) => void
  onSplitThread?: (runtimeId: string, taskId: string) => void
  onStartBackground: (task: Task) => void
  onBrowse?: () => void
  onProject: () => void
  onSelectLocalRepository: (repositoryId: string) => void
  onSelectRemote: (
    source: TaskSource,
    repository: Repository,
    autoProject?: boolean,
    autoProjectExecution?: Task['autoProjectExecution'],
    modelSelection?: Task['modelSelection'],
    modelSelectionDifficulty?: Task['modelSelectionDifficulty'],
    sourceTask?: Task,
  ) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const store = useWorkspace()
  const [switching, setSwitching] = useState(false)
  const [starterInsert, setStarterInsert] = useState<StarterInsert | null>(null)
  const [quickStartOpen, setQuickStartOpen] = useState(() => {
    try {
      return window.localStorage.getItem(QUICK_START_DISMISSED_KEY) === '0'
    } catch {
      return false
    }
  })
  const [discoveredRepos, setDiscoveredRepos] = useState<
    Array<{ name: string; path: string; hasOrca: boolean; hasConductor: boolean }>
  >([])
  const [addingRepoPath, setAddingRepoPath] = useState('')
  const [copiedCli, setCopiedCli] = useState('')
  const [installingCli, setInstallingCli] = useState('')
  const task = store.workspace.tasks.find((item) => item.id === taskId)
  const scratchRepository = useMemo(
    () => store.workspace.repositories.find((repo) => repo.kind === 'scratch'),
    [store.workspace.repositories],
  )
  const copyInstallCommand = (entry: (typeof QUICK_START_CLI_COMMANDS)[number]) => {
    void copyTextToClipboard(entry.command).then(() => {
      setCopiedCli(entry.id)
      setTimeout(() => setCopiedCli(''), 1800)
    })
  }
  const runCliSetupInTerminal = async (entry: (typeof QUICK_START_CLI_COMMANDS)[number]) => {
    if (!store.connected || installingCli) return
    setInstallingCli(entry.id)
    try {
      const terminal = await store.request(
        '/api/terminals/workspace',
        { name: `Setup · ${entry.name}`, command: entry.command },
        responses.terminal,
      )
      host.navigate({ viewId: 'terminals', entityId: terminal.id })
    } catch {
      copyInstallCommand(entry)
    } finally {
      setInstallingCli('')
    }
  }
  const realRepositories = useMemo(
    () => store.workspace.repositories.filter((repo) => repo.kind !== 'scratch' && !repo.archived),
    [store.workspace.repositories],
  )
  const needsProject = store.connected && realRepositories.length === 0
  const availability = useHarnessAvailability(
    task?.repositoryId,
    temporary && store.connected,
    store.workspace.agents,
    false,
    !!task &&
      containerSandboxEnabled(
        taskContainerSandbox(
          task,
          store.snapshot?.defaults,
          store.workspace.repositories.find((repo) => repo.id === task.repositoryId),
        ),
      ),
  )
  const noAvailableHarnesses =
    store.connected &&
    !availability.loading &&
    availability.loaded &&
    availability.available.size === 0
  const canDiscoverLocal =
    needsProject &&
    quickStartOpen &&
    store.snapshot?.localRepoDiscoverySupported === true &&
    store.snapshot?.owner === true
  useEffect(() => {
    if (!canDiscoverLocal) {
      setDiscoveredRepos([])
      return
    }
    let cancelled = false
    void store
      .request('/api/scm/repositories/discover', {}, discoveredReposResponseSchema)
      .then((result) => {
        if (!cancelled) setDiscoveredRepos(result.candidates.slice(0, 6))
      })
      .catch(() => {
        if (!cancelled) setDiscoveredRepos([])
      })
    return () => {
      cancelled = true
    }
  }, [canDiscoverLocal, store.activeRuntimeId, store.request])
  const toggleQuickStart = () => {
    setQuickStartOpen(!quickStartOpen)
    try {
      window.localStorage.setItem(QUICK_START_DISMISSED_KEY, quickStartOpen ? '1' : '0')
    } catch {
      // Storage unavailable.
    }
  }
  const quickAddRepository = async (candidate: { name: string; path: string }) => {
    if (addingRepoPath) return
    setAddingRepoPath(candidate.path)
    try {
      const added = await store.request(
        '/api/scm/repositories/add',
        { path: candidate.path, name: candidate.name },
        mutableStruct({ id: Schema.String }),
      )
      setDiscoveredRepos((current) => current.filter((item) => item.path !== candidate.path))
      onSelectLocalRepository(added.id)
    } catch {
      // Let the user use the full project picker if adding directly fails.
    } finally {
      setAddingRepoPath('')
    }
  }
  // Publish before paint so the sidebar never renders a frame without its selected draft.
  useLayoutEffect(() => {
    onDraftChange?.(task ?? null, store.activeRuntimeId)
  }, [task, store.activeRuntimeId, onDraftChange])
  useLayoutEffect(
    () => () => onDraftChange?.(null, store.activeRuntimeId),
    [store.activeRuntimeId, onDraftChange],
  )
  if (!task) return null
  const workspaceControls: WorkspaceControls = (access) => (
    <ComposerWorkspace
      task={task}
      disabled={switching}
      onMachineMoving={setSwitching}
      onSelectRemote={temporary ? onSelectRemote : undefined}
    >
      {access}
    </ComposerWorkspace>
  )
  const hasMigrationCandidate = discoveredRepos.some((repo) => repo.hasOrca || repo.hasConductor)
  const insertStarter = (text: string) =>
    setStarterInsert({ id: randomUUID(), text, replaceKey: 'startup-starter-prompt' })
  const selectedRepo = store.workspace.repositories.find((repo) => repo.id === task.repositoryId)
  const hasGitRepositories = realRepositories.some((repo) => repo.kind !== 'folder')
  const starters = buildWorkHomeStarters({
    hasGitRepositories,
    selectedRepositoryKind: selectedRepo?.kind,
  })
  const canRace =
    onStartRace && store.snapshot?.modelRaceSupported === true && realRepositories.length > 0
  const launch: StartupLaunch = {
    insert: starterInsert,
    onInsertApplied: () => setStarterInsert(null),
    content: (
      <>
        <StartupShelf
          hidden={!!task.draft.trim()}
          starters={starters}
          onPrompt={insertStarter}
          onRace={
            canRace
              ? () =>
                  onStartRace(
                    task.draft.trim() || undefined,
                    realRepositories.some((repo) => repo.id === task.repositoryId)
                      ? task.repositoryId
                      : realRepositories[0]?.id,
                  )
              : undefined
          }
        />
        <WorkHomeDesk
          onOpenThread={onOpenThread}
          onReviewThread={onReviewThread}
          onSplitThread={onSplitThread}
        />
        {(needsProject || noAvailableHarnesses) && (
          <section aria-label={uiText('Quick start')} className="startup-quick-start text-xs">
            <button
              type="button"
              className="mx-auto flex min-h-7 max-w-full items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-muted-foreground hover:bg-control-hover hover:text-foreground"
              aria-expanded={quickStartOpen}
              onClick={toggleQuickStart}
            >
              <span className={noAvailableHarnesses ? 'text-status-warning' : undefined}>
                {noAvailableHarnesses ? uiText('No coding agent available') : uiText('No project')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-foreground">
                {noAvailableHarnesses ? uiText('Set up agent') : uiText('Choose a project')}
              </span>
              <ChevronRight
                className={quickStartOpen ? 'size-3.5 rotate-90' : 'size-3.5'}
                aria-hidden="true"
              />
            </button>
            {quickStartOpen && (
              <div className="divide-y divide-border-hairline border-t border-border-hairline">
                {noAvailableHarnesses && (
                  <div className="space-y-2 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {uiText(
                          'No coding agent CLI was detected on this computer yet. Install or sign in directly in a Dovo terminal, then re-check.',
                        )}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => availability.refresh()}>
                          {uiText('Re-check')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => host.navigate({ viewId: 'agents' })}
                        >
                          {uiText('Set up an agent')}
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_START_CLI_COMMANDS.map((entry) => (
                        <div key={entry.id} className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-7 px-2 text-micro"
                            disabled={installingCli !== ''}
                            onClick={() => void runCliSetupInTerminal(entry)}
                          >
                            {installingCli === entry.id
                              ? uiText('Opening terminal…')
                              : uiText(`Install ${entry.label} in terminal`)}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-micro"
                            onClick={() => copyInstallCommand(entry)}
                          >
                            {copiedCli === entry.id ? uiText('Copied') : uiText('Copy')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {needsProject && (
                  <div className="space-y-2 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {discoveredRepos.length
                          ? uiText('Add a local Git repository in one click:')
                          : uiText('Add a project folder to run agents against your codebase.')}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {scratchRepository && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              onSelectLocalRepository(scratchRepository.id)
                              insertStarter(SCRATCH_SANDBOX_PROMPT)
                            }}
                          >
                            {uiText('Try in Scratch Sandbox')}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={onProject}>
                          {uiText('Choose folder')}
                        </Button>
                        {(hasMigrationCandidate || store.snapshot?.workspaceMigrationSupported) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => host.navigate({ viewId: 'projects' })}
                          >
                            {uiText('Import Orca / Conductor')}
                          </Button>
                        )}
                      </div>
                    </div>
                    {discoveredRepos.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {discoveredRepos.slice(0, 4).map((repo) => (
                          <Button
                            key={repo.path}
                            size="sm"
                            variant="secondary"
                            disabled={addingRepoPath !== ''}
                            onClick={() => void quickAddRepository(repo)}
                          >
                            {addingRepoPath === repo.path ? uiText('Adding…') : `+ ${repo.name}`}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </>
    ),
  }
  if (renderThread)
    return renderThread(
      task,
      undefined,
      temporary,
      temporary ? onSelectRemote : undefined,
      onStartBackground,
      launch,
    )
  return (
    <div
      data-startup-draft=""
      className="startup-draft flex h-full min-h-0 flex-col overflow-y-auto"
    >
      <TaskEmptyState
        task={task}
        disabled={switching}
        onMoving={setSwitching}
        onSelectRemote={temporary ? onSelectRemote : undefined}
        welcome
        onBrowse={onBrowse}
        projectName={
          store.workspace.repositories.find(
            (repo) => repo.id === task.repositoryId && repo.kind !== 'scratch',
          )?.name
        }
      />
      <div className="mb-auto w-full shrink-0 pb-8">
        <ErrorBoundary
          scope="pane"
          label="Composer"
          diagnosticContext={{ surface: 'startup composer' }}
        >
          <Composer
            startup
            composerInsert={launch.insert}
            onComposerInsertApplied={launch.onInsertApplied}
            onStartBackground={onStartBackground}
            onSelectRemote={temporary ? onSelectRemote : undefined}
            task={task}
            temporary={temporary}
            workspaceMoving={switching}
            onPending={() => {}}
            workspaceControls={workspaceControls}
          />
        </ErrorBoundary>
        {launch.content}
      </div>
    </div>
  )
}
