import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { WorkspaceControls } from '../chat/composer/composer-workspace'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Schema } from 'effect'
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
import { Button, useHarnessAvailability } from '@dovo/studio-ui'
import { ComposerWorkspace } from '../chat/composer/composer-workspace'
import { Composer } from '../chat/composer/composer'
import type { SelectRemoteProject } from '../chat/composer/composer-project'
import { TaskEmptyState } from './task-empty-state'
import type { TaskSource } from '../list/task-collection'
import type { Repository } from '@dovo/studio-core'
import {
  mutableArray,
  mutableStruct,
  nextThreadDraft,
  randomUUID,
  taskMachineDraft,
} from '@dovo/protocol'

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
const STARTER_PROMPTS = [
  'Map this codebase and its key entry points',
  'Review uncommitted changes for bugs or regressions',
  'Find the highest-impact performance wins here',
] as const

export function StartupDraft({
  onProject,
  onCommit,
  onBrowse,
  onDraftChange,
  onBackgroundStarted,
  onStartRace,
  renderThread,
}: {
  onProject: () => void
  onCommit: (task: Task) => void
  onBrowse?: () => void
  onDraftChange?: (task: Task | null, runtimeId: string | null) => void
  onBackgroundStarted?: () => void
  onStartRace?: (initialPrompt?: string, initialRepositoryId?: string) => void
  renderThread?: (
    task: Task,
    workspaceControls: WorkspaceControls | undefined,
    temporary: boolean,
    onSelectRemote?: SelectRemoteProject,
    onStartBackground?: (task: Task) => void,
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
  const selectedRepositoryId =
    selection?.runtimeId === store.activeRuntimeId ? selection.repositoryId : recovery?.repositoryId
  const repository = store.workspace.repositories.find((item) =>
    selectedRepositoryId ? item.id === selectedRepositoryId : item.kind === 'scratch',
  )
  const autoProject =
    selection?.runtimeId === store.activeRuntimeId
      ? selection.autoProject
      : defaultTaskProjectSelection(store.snapshot, repository).autoProject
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
      ...(recovery && recovery.repositoryId === repository?.id ? { id: recovery.taskId } : {}),
      harnessCustomized: selection?.modelSelection ? true : undefined,
    }),
    [store.activeRuntimeId, repository?.id, store.connection?.token, recovery?.taskId],
  )
  // Once saved, repository updates must not create a replacement task/provider.
  const task =
    committedTask ??
    (selection?.runtimeId === store.activeRuntimeId ? selection.task : undefined) ??
    initialTask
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
  ) => ReactNode
  onDraftChange?: (task: Task | null, runtimeId: string | null) => void
  onStartRace?: (initialPrompt?: string, initialRepositoryId?: string) => void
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
  const [starterInsert, setStarterInsert] = useState<{
    id: string
    text: string
    replaceKey?: string
  } | null>(null)
  const [dismissedQuickStart, setDismissedQuickStart] = useState(() => {
    try {
      return window.localStorage.getItem(QUICK_START_DISMISSED_KEY) === '1'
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
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        void navigator.clipboard.writeText(entry.command).then(() => {
          setCopiedCli(entry.id)
          setTimeout(() => setCopiedCli(''), 1800)
        })
      }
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
    Boolean(task?.containerSandbox),
  )
  const noAvailableHarnesses =
    store.connected &&
    !availability.loading &&
    availability.loaded &&
    availability.available.size === 0
  const canDiscoverLocal =
    needsProject &&
    !dismissedQuickStart &&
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
  const toggleQuickStart = (dismissed: boolean) => {
    setDismissedQuickStart(dismissed)
    try {
      if (dismissed) window.localStorage.setItem(QUICK_START_DISMISSED_KEY, '1')
      else window.localStorage.removeItem(QUICK_START_DISMISSED_KEY)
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
  if (renderThread)
    return renderThread(
      task,
      undefined,
      temporary,
      temporary ? onSelectRemote : undefined,
      onStartBackground,
    )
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
  const showQuickStart = (needsProject || noAvailableHarnesses) && !dismissedQuickStart
  const hasMigrationCandidate = discoveredRepos.some((repo) => repo.hasOrca || repo.hasConductor)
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
        <Composer
          startup
          composerInsert={starterInsert}
          onComposerInsertApplied={() => setStarterInsert(null)}
          onStartBackground={onStartBackground}
          task={task}
          temporary={temporary}
          workspaceMoving={switching}
          onPending={() => {}}
          workspaceControls={workspaceControls}
        />
        {temporary && !task.draft.trim() && (
          <div
            className="mx-auto mt-3 flex max-w-3xl flex-wrap items-center justify-center gap-1.5 px-4"
            aria-label={uiText('Starter prompts')}
          >
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() =>
                  setStarterInsert({
                    id: randomUUID(),
                    text: prompt,
                    replaceKey: 'startup-starter-prompt',
                  })
                }
                className="rounded-full border border-border-hairline bg-control-bg/70 px-3 py-1 text-xs text-ink-secondary transition-colors hover:border-border-default hover:bg-control-hover hover:text-ink-primary"
              >
                {uiText(prompt)}
              </button>
            ))}
            {onStartRace &&
              store.snapshot?.modelRaceSupported === true &&
              realRepositories.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onStartRace(
                      task.draft.trim() || undefined,
                      realRepositories.some((repo) => repo.id === task.repositoryId)
                        ? task.repositoryId
                        : realRepositories[0]?.id,
                    )
                  }
                  className="rounded-full border border-primary/40 bg-primary/5 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                >
                  {uiText('Race models…')}
                </button>
              )}
          </div>
        )}
        {showQuickStart && (
          <section aria-label={uiText('Quick start')} className="mx-auto mt-4 max-w-3xl px-4">
            <div className="rounded-xl border border-border/70 bg-card/60 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{uiText('Quick start')}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {!noAvailableHarnesses ? '✓' : '1.'} {uiText('Agent')} ·{' '}
                    {!needsProject ? '✓' : '2.'} {uiText('Project')} · 3. {uiText('First prompt')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => toggleQuickStart(true)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {uiText('Dismiss')}
                </button>
              </div>
              {noAvailableHarnesses && (
                <div className="mt-2.5 space-y-2 rounded-[var(--radius-control)] border border-status-warning-border bg-status-warning-soft px-3 py-2">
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
                          className="h-7 px-2 text-[11px]"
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
                          className="h-7 px-2 text-[11px]"
                          onClick={() => {
                            if (typeof navigator === 'undefined' || !navigator.clipboard) return
                            void navigator.clipboard.writeText(entry.command).then(() => {
                              setCopiedCli(entry.id)
                              setTimeout(() => setCopiedCli(''), 1800)
                            })
                          }}
                        >
                          {copiedCli === entry.id ? uiText('Copied') : uiText('Copy')}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {needsProject && (
                <div className="mt-2.5 space-y-2">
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
                            setStarterInsert({
                              id: randomUUID(),
                              text: SCRATCH_SANDBOX_PROMPT,
                              replaceKey: 'startup-starter-prompt',
                            })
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
          </section>
        )}
        {!showQuickStart && (needsProject || noAvailableHarnesses) && (
          <div className="mt-3 text-center">
            <button
              type="button"
              onClick={() => toggleQuickStart(false)}
              className="text-xs text-muted-foreground/70 hover:text-foreground"
            >
              {uiText('Show quick start')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
