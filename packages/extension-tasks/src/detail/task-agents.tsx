import { useConfirmStopSubagents } from './confirm-stop'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ChildThreadName } from './child-thread-name'
import { childAccessLabel, childAttention, remoteChildFacts } from './active-subagents-strip'
import { TaskWorkflows } from './task-workflows'
import {
  buildThreadTree,
  containerSandboxEnabled,
  defaultTaskHarness,
  isCaptain,
  mutableStruct,
  nativeFailureKey,
  providerDisplayName,
  resolveScopedAgents,
  resolveTaskAgent,
  threadFailureKey,
  taskFailureVersion,
  subagentVisible,
  taskContainerSandbox,
  taskFamilyIds,
  taskThreadInputSummary,
  threadDescendants,
  unlistedThreadBranches,
  visibleThreadChildren,
  workspacePatchResultSchema,
  type TaskHarness,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { taskRowPatch } from '../list/task-row-actions'
import { NestedThreads } from '../list/nested-threads'
import { WorkerProgressCheck } from './worker-progress'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { subagentElapsed, subagentMetadata } from '@dovo/studio-core'
import {
  type Task,
  type WorkspaceContextValue,
  useAppPreferences,
  updateAppPreferences,
  responses,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Bot, ChevronRight, Plus, X } from 'lucide-react'
import { useStudioHost } from '@dovo/studio-core'
import {
  Button,
  Input,
  MessageResponse,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Toggle,
  cn,
  useHarnessAvailability,
  useHarnessCatalog,
} from '@dovo/studio-ui'
import { compareTimestampsDescending, indexTaskSubagents, taskFamilyRunToken } from '@dovo/protocol'
import type { DynamicWorkflowRun, PreservedSubagent, Subagent, SwarmSession } from '@dovo/protocol'
import { DynamicWorkflowStepCard, SwarmBoardPanel } from '../chat/competitive-workspace-ui'
import { DirectorSettings } from '../directors/director-settings'
import { DirectorThreadsPanel } from '../directors/director-threads-panel'
const SUBAGENT_PRESETS = [
  {
    id: 'reviewer',
    label: 'Code reviewer',
    name: 'Code reviewer',
    permission: 'read-only' as const,
    prompt: 'Review the recent changes in this workspace for bugs, edge cases, and missing tests.',
  },
  {
    id: 'researcher',
    label: 'Researcher',
    name: 'Codebase researcher',
    permission: 'read-only' as const,
    prompt: 'Investigate the relevant modules and summarize the architecture and key files.',
  },
  {
    id: 'helper',
    label: 'Parallel helper',
    name: 'Parallel helper',
    permission: 'inherit' as const,
    prompt: '',
  },
] as const

const spawnManualResultSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  status: Schema.String,
})

const taskAgentsPreferenceKeys = ['hideFinishedSubagents'] as const

const selectTaskAgentsWorkspace = (store: WorkspaceContextValue) => ({
  connected: store.connected,
  workspace: store.workspace,
  request: store.request,
  snapshot: store.snapshot,
  activeRuntimeId: store.activeRuntimeId,
})

const DEFAULT_MODEL_VALUE = '__default__'
const DEFAULT_REASONING_VALUE = '__default__'

function formatSubagentHandoff(name: string, summary: string, branch?: string) {
  const trimmed = summary.trim().slice(0, 4000)
  const header = branch
    ? `Subagent "${name}" (branch \`${branch}\`) finished with:`
    : `Subagent "${name}" finished with:`
  return `${header}\n\n${trimmed}`
}

export function TaskAgents({
  task,
  onOpenThread,
  onInsertResult,
  onOpenBeside,
  onOpenPull,
  onShowRequests,
  defaultSpawnOpen = false,
}: {
  task: Task
  onOpenThread: (thread: { taskId: string; agent: Subagent }) => void
  /** Opens a thread of this computer beside a Director. */
  onOpenBeside?: (taskId: string) => void
  onOpenPull?: (url: string) => void
  onShowRequests?: () => void
  onInsertResult?: (text: string) => void
  defaultSpawnOpen?: boolean
}) {
  const host = useStudioHost()
  const { connected, workspace, request, snapshot, activeRuntimeId } =
    useSelectedWorkspace(selectTaskAgentsWorkspace)
  const { hideFinishedSubagents } = useAppPreferences(taskAgentsPreferenceKeys)
  const confirmStop = useConfirmStopSubagents(task)
  const uiText = useInterfaceText()
  const [stopping, setStopping] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [spawnOpen, setSpawnOpen] = useApplicationState(defaultSpawnOpen)
  const [spawnName, setSpawnName] = useApplicationState('Code reviewer')
  const [spawnPrompt, setSpawnPrompt] = useApplicationState('')
  const [spawnTarget, setSpawnTarget] = useApplicationState('inherit')
  const [spawnModel, setSpawnModel] = useApplicationState(DEFAULT_MODEL_VALUE)
  const [spawnReasoning, setSpawnReasoning] = useApplicationState(DEFAULT_REASONING_VALUE)
  const [spawnReadOnly, setSpawnReadOnly] = useApplicationState(true)
  const [spawnWorktree, setSpawnWorktree] = useApplicationState(false)
  const [spawning, setSpawning] = useApplicationState(false)
  const [launchedNotice, setLaunchedNotice] = useApplicationState<{
    id: string
    name: string
  } | null>(null)
  useEffect(() => {
    if (defaultSpawnOpen) setSpawnOpen(true)
  }, [defaultSpawnOpen])
  const canManualSpawn =
    connected && snapshot?.manualSubagentSpawnSupported === true && !task.archived && !task.replica
  const taskRepo = workspace.repositories.find((repo) => repo.id === task.repositoryId)
  const canSpawnWorktree =
    snapshot?.localSubagentWorktreeSupported === true && !!taskRepo && !taskRepo.kind
  const scopedAgents = useMemo(
    () =>
      resolveScopedAgents(snapshot?.defaults, task.bot ? undefined : taskRepo, workspace.agents),
    [snapshot?.defaults, task.bot, taskRepo, workspace.agents],
  )
  const availability = useHarnessAvailability(
    task.repositoryId,
    spawnOpen && canManualSpawn,
    scopedAgents,
    false,
    containerSandboxEnabled(taskContainerSandbox(task, snapshot?.defaults, taskRepo)),
  )
  const targetOptions = useMemo(() => {
    const items: Array<{ value: string; label: string }> = [
      { value: 'inherit', label: 'Same harness & model as this thread' },
    ]
    const seen = new Set<string>(['inherit'])
    for (const agent of scopedAgents) {
      const value = `agent:${agent.id}`
      if (seen.has(value)) continue
      if (availability.available.size > 0 && !availability.available.has(value)) continue
      seen.add(value)
      items.push({ value, label: agent.name })
    }
    const providers = [
      'codex',
      'claude',
      'opencode',
      'cursor',
      'copilot',
      'pi',
      'hermes',
      'vibe',
      'grok',
      'muse',
    ] as const
    for (const provider of providers) {
      const value = `harness:${provider}`
      if (availability.available.size > 0 && !availability.available.has(value)) continue
      items.push({ value, label: providerDisplayName(provider) })
    }
    return items
  }, [scopedAgents, availability.available])
  const previewHarness = useMemo<TaskHarness>(() => {
    if (spawnTarget.startsWith('agent:')) {
      const id = spawnTarget.slice('agent:'.length)
      const preset = scopedAgents.find((agent) => agent.id === id)
      if (preset) return preset
    }
    if (spawnTarget.startsWith('harness:')) {
      const provider = spawnTarget.slice('harness:'.length) as Parameters<
        typeof defaultTaskHarness
      >[0]
      return defaultTaskHarness(provider)
    }
    return resolveTaskAgent(task, workspace.agents) ?? defaultTaskHarness('codex')
  }, [spawnTarget, scopedAgents, task, workspace.agents])
  const { catalog: spawnCatalog } = useHarnessCatalog(previewHarness, spawnOpen && canManualSpawn)
  const visibleModels = useMemo(
    () => (spawnCatalog?.models ?? []).filter((item) => !item.hidden),
    [spawnCatalog],
  )
  const selectedModelEntry = useMemo(
    () =>
      visibleModels.find(
        (item) =>
          item.id === (spawnModel === DEFAULT_MODEL_VALUE ? previewHarness.model : spawnModel),
      ),
    [visibleModels, spawnModel, previewHarness.model],
  )
  const reasoningOptions = useMemo(
    () => selectedModelEntry?.reasoning ?? spawnCatalog?.reasoning ?? [],
    [selectedModelEntry, spawnCatalog],
  )
  useEffect(() => {
    if (
      spawnReasoning !== DEFAULT_REASONING_VALUE &&
      !reasoningOptions.some((option) => option.id === spawnReasoning)
    ) {
      setSpawnReasoning(DEFAULT_REASONING_VALUE)
    }
  }, [reasoningOptions, spawnReasoning, setSpawnReasoning])
  const handleTargetChange = (nextTarget: string) => {
    setSpawnTarget(nextTarget)
    setSpawnModel(DEFAULT_MODEL_VALUE)
    setSpawnReasoning(DEFAULT_REASONING_VALUE)
  }
  const handleModelChange = (nextModel: string) => {
    setSpawnModel(nextModel)
    const nextEntry = visibleModels.find(
      (item) => item.id === (nextModel === DEFAULT_MODEL_VALUE ? previewHarness.model : nextModel),
    )
    const nextReasoningOptions = nextEntry?.reasoning ?? spawnCatalog?.reasoning ?? []
    if (
      spawnReasoning !== DEFAULT_REASONING_VALUE &&
      !nextReasoningOptions.some((option) => option.id === spawnReasoning)
    ) {
      setSpawnReasoning(DEFAULT_REASONING_VALUE)
    }
  }
  const launchSubagent = async () => {
    if (!spawnName.trim() || !spawnPrompt.trim() || spawning) return
    setSpawning(true)
    setError('')
    try {
      const targetPayload = spawnTarget.startsWith('agent:')
        ? { agentId: spawnTarget.slice('agent:'.length) }
        : spawnTarget.startsWith('harness:')
          ? { provider: spawnTarget.slice('harness:'.length) }
          : {}
      const modelPayload =
        spawnModel !== DEFAULT_MODEL_VALUE && spawnModel.trim() ? { model: spawnModel.trim() } : {}
      const reasoningPayload =
        spawnReasoning !== DEFAULT_REASONING_VALUE && spawnReasoning.trim()
          ? { reasoning: spawnReasoning.trim() }
          : {}
      const launched = await request(
        '/api/tasks/subagent-spawn',
        {
          taskId: task.id,
          name: spawnName.trim(),
          prompt: spawnPrompt.trim(),
          ...targetPayload,
          ...modelPayload,
          ...reasoningPayload,
          ...(spawnReadOnly ? { permission: 'read-only' } : {}),
          ...(canSpawnWorktree && spawnWorktree ? { execution: 'worktree' } : {}),
        },
        spawnManualResultSchema,
      )
      setLaunchedNotice({ id: launched.id, name: launched.name || spawnName.trim() })
      setSpawnPrompt('')
      setSpawnOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSpawning(false)
    }
  }
  const completeChild = async (child: Task) => {
    setStopping(true)
    setError('')
    try {
      await request(
        '/api/workspace',
        taskRowPatch(child, { archived: !child.archived, snoozedUntil: null }),
        workspacePatchResultSchema,
        'PATCH',
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setStopping(false)
    }
  }
  const stopAgents = async (target = task, stopTurn = false, childId?: string) => {
    setStopping(true)
    setError('')
    try {
      if (!stopTurn && !childId && !(await confirmStop())) return
      await request(
        stopTurn ? '/api/tasks/cancel' : '/api/tasks/stop-agents',
        stopTurn
          ? { id: target.id, runId: target.activeRunId }
          : { id: target.id, runToken: taskFamilyRunToken(workspace.tasks, target.id), childId },
        responses.ok,
      )
    } catch (error) {
      setError(String(error))
    } finally {
      setStopping(false)
    }
  }
  const [now, setNow] = useApplicationState(Date.now)
  const [openKeys, setOpenKeys] = useApplicationState<Record<string, boolean>>({})
  const indexed = useMemo(() => indexTaskSubagents(workspace.tasks), [workspace.tasks])
  const { tasksById, ownerByAgent } = useMemo(() => {
    const byId = new Map<string, Task>()
    const byAgent = new WeakMap<Subagent, Task>()
    for (const item of workspace.tasks) {
      byId.set(item.id, item)
      for (const record of item.subagents ?? []) byAgent.set(record, item)
    }
    return { tasksById: byId, ownerByAgent: byAgent }
  }, [workspace.tasks])
  const tree = useMemo(() => {
    const repoMap = new Map(workspace.repositories.map((repo) => [repo.id, repo]))
    return buildThreadTree(
      workspace.tasks.map((item) => {
        const repository = repoMap.get(item.repositoryId)
        return {
          key: JSON.stringify([activeRuntimeId, item.id]),
          task: item,
          needsInput: false,
          projectName:
            repository?.kind === 'scratch' ? 'No Project' : (repository?.name ?? 'No Project'),
          source: {
            runtimeId: activeRuntimeId,
            name: 'This computer',
            online: connected,
            snapshot,
          },
        }
      }),
    )
  }, [workspace.tasks, workspace.repositories, snapshot, activeRuntimeId, connected])
  const remoteFacts = useMemo(
    () =>
      remoteChildFacts(
        workspace.tasks,
        activeRuntimeId,
        snapshot?.subagentPermissionMetadataSupported === true,
      ),
    [workspace.tasks, activeRuntimeId, snapshot?.subagentPermissionMetadataSupported],
  )
  const thread = tree.nodes.get(JSON.stringify([activeRuntimeId, task.id]))
  const agents = useMemo(() => indexed(task), [indexed, task])
  const { remote, visibleBranches, visibleRemote } = useMemo(() => {
    const listed = new Set(
      [
        task.id,
        ...agents
          .filter((agent) => agent.source === 'dovo')
          .map((agent) => agent.taskId ?? agent.id),
      ].map((id) => JSON.stringify([activeRuntimeId, id])),
    )
    const nextBranches = thread ? unlistedThreadBranches(thread, listed) : []
    const nextRemote = nextBranches.flatMap((branch) => threadDescendants(branch.children))
    const nextVisibleBranches = nextBranches.map((branch) => ({
      ...branch,
      children: visibleThreadChildren(
        branch.children,
        hideFinishedSubagents,
        task.acknowledgedSubagentFailures,
      ),
    }))
    const nextVisibleRemote = nextVisibleBranches.flatMap((branch) =>
      threadDescendants(branch.children),
    )
    return {
      remote: nextRemote,
      visibleBranches: nextVisibleBranches,
      visibleRemote: nextVisibleRemote,
    }
  }, [
    task.id,
    task.acknowledgedSubagentFailures,
    agents,
    activeRuntimeId,
    thread,
    hideFinishedSubagents,
  ])
  const failureKey = useCallback(
    (agent: Subagent) => {
      const child = agent.source === 'dovo' ? tasksById.get(agent.taskId ?? agent.id) : undefined
      return child
        ? threadFailureKey(
            snapshot?.runtimeId ?? activeRuntimeId,
            child.id,
            taskFailureVersion(child),
          )
        : nativeFailureKey(ownerByAgent.get(agent)?.id ?? task.id, agent)
    },
    [tasksById, ownerByAgent, snapshot?.runtimeId, activeRuntimeId, task.id],
  )
  const visibleAgents = useMemo(() => {
    const filtered = agents.filter((agent) =>
      subagentVisible(
        agent,
        hideFinishedSubagents,
        task.acknowledgedSubagentFailures?.includes(failureKey(agent)),
      ),
    )
    const attentionTier = (agent: Subagent) => {
      const childId = agent.source === 'dovo' ? (agent.taskId ?? agent.id) : undefined
      const attention =
        connected && childId ? childAttention(taskThreadInputSummary(snapshot, childId)) : undefined
      if (attention === 'Needs approval') return 0
      if (attention) return 1
      if (
        agent.status === 'failed' &&
        !task.acknowledgedSubagentFailures?.includes(failureKey(agent))
      ) {
        return 2
      }
      return 3
    }
    return filtered
      .map((agent, index) => ({ agent, index, tier: attentionTier(agent) }))
      .sort((a, b) => a.tier - b.tier || a.index - b.index)
      .map(({ agent }) => agent)
  }, [
    agents,
    hideFinishedSubagents,
    task.acknowledgedSubagentFailures,
    failureKey,
    connected,
    snapshot,
  ])
  const hidden = agents.length - visibleAgents.length + remote.length - visibleRemote.length
  const activeAgents = useMemo(
    () => new Set(connected ? indexed(task, true) : []),
    [connected, indexed, task],
  )
  const canStopRemote = useMemo(() => {
    if (!connected) return false
    const family = taskFamilyIds(workspace.tasks, task.id)
    return workspace.tasks.some(
      (item) =>
        family.has(item.id) &&
        item.threadWatches?.some(
          (watch) =>
            watch.delegated && !watch.stopRequested && watch.snapshot?.phase !== 'completed',
        ),
    )
  }, [connected, workspace.tasks, task.id])
  const acknowledgeFailure = async (key: string) => {
    setStopping(true)
    setError('')
    try {
      await request('/api/tasks/acknowledge-subagent-failure', { id: task.id, key }, responses.ok)
    } catch (error) {
      setError(String(error))
    } finally {
      setStopping(false)
    }
  }
  const live = connected
  const working =
    activeAgents.size +
    remote.filter((child) => child.online && !child.paused && child.phase === 'running').length
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [working])
  const [dynamicWorkflows, setDynamicWorkflows] = useApplicationState<DynamicWorkflowRun[]>([])
  const [swarms, setSwarms] = useApplicationState<SwarmSession[]>([])
  const [preservedSubagents, setPreservedSubagents] = useApplicationState<PreservedSubagent[]>([])
  useEffect(() => {
    if (!connected) return
    let active = true
    if (snapshot?.dynamicWorkflowsSupported) {
      void request('/api/workflows/dynamic/list', { taskId: task.id }, Schema.Unknown)
        .then((res) => {
          if (!active) return
          const list = (res as { workflows?: DynamicWorkflowRun[] })?.workflows
          if (Array.isArray(list)) setDynamicWorkflows(list)
        })
        .catch(() => {})
    }
    if (snapshot?.swarmsSupported) {
      void request('/api/swarms/list', { taskId: task.id }, Schema.Unknown)
        .then((res) => {
          if (!active) return
          const list = (res as { swarms?: SwarmSession[] })?.swarms
          if (Array.isArray(list)) setSwarms(list)
        })
        .catch(() => {})
    }
    if (snapshot?.subagentRecoveryAndSandboxReuseSupported) {
      void request(
        '/api/subagents/preserved',
        { action: 'list', parentTaskId: task.id },
        Schema.Unknown,
      )
        .then((res) => {
          if (!active) return
          const list = (res as { subagents?: PreservedSubagent[] })?.subagents
          if (Array.isArray(list)) {
            setPreservedSubagents(
              list
                .map((item, index) => ({ item, index }))
                .sort(
                  (a, b) =>
                    compareTimestampsDescending(a.item.preservedAt, b.item.preservedAt) ||
                    b.index - a.index,
                )
                .map(({ item }) => item),
            )
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [
    connected,
    task.id,
    request,
    snapshot?.dynamicWorkflowsSupported,
    snapshot?.swarmsSupported,
    snapshot?.subagentRecoveryAndSandboxReuseSupported,
  ])
  const director = isCaptain(task)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const showDetails = !director || detailsOpen
  const tabs = director && !task.replica && !task.archivedAt && (
    <div
      role="tablist"
      aria-label={uiText('Director')}
      className="flex gap-1 border-b border-border-hairline px-4 py-2"
    >
      {(
        [
          [false, 'Threads'],
          [true, 'Settings'],
        ] as const
      ).map(([settings, label]) => (
        <Button
          key={label}
          type="button"
          role="tab"
          size="sm"
          variant={settingsOpen === settings ? 'secondary' : 'ghost'}
          aria-selected={settingsOpen === settings}
          className="h-7 px-2.5 text-xs"
          onClick={() => setSettingsOpen(settings)}
        >
          {uiText(label)}
        </Button>
      ))}
    </div>
  )
  if (tabs && settingsOpen)
    return (
      <section className="flex min-h-full flex-col" aria-label={uiText('Director settings')}>
        {tabs}
        <DirectorSettings task={task} />
      </section>
    )
  return (
    <section className="flex min-h-full flex-col" aria-label={director ? 'Crew' : 'Subagents'}>
      {tabs}
      <TaskWorkflows task={task} onOpenThread={onOpenThread} />
      {tabs && (
        <DirectorThreadsPanel
          task={task}
          onOpenThread={onOpenBeside}
          onOpenPull={onOpenPull}
          onShowRequests={onShowRequests}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-muted-foreground">
        <span className="text-xs font-medium text-muted-foreground">
          {director ? (
            <button
              type="button"
              aria-expanded={detailsOpen}
              className="inline-flex items-center gap-1 hover:text-foreground"
              onClick={() => setDetailsOpen(!detailsOpen)}
            >
              <ChevronRight
                aria-hidden="true"
                className={cn('size-3 transition-transform', detailsOpen && 'rotate-90')}
              />
              {uiText('Crew details')}
            </button>
          ) : (
            uiText('Spawned agents')
          )}
        </span>
        <div className="flex items-center gap-2 text-xs">
          {canManualSpawn && (
            <Button
              size="sm"
              variant={spawnOpen ? 'secondary' : 'outline'}
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => setSpawnOpen(!spawnOpen)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Spawn
            </Button>
          )}
          {showDetails && (
            <>
              <span>Hide finished</span>
              <Toggle
                label="Hide finished"
                checked={hideFinishedSubagents}
                onChange={(hideFinishedSubagents) =>
                  updateAppPreferences({ hideFinishedSubagents })
                }
              />
            </>
          )}
        </div>
      </div>
      {canManualSpawn && spawnOpen && (
        <div className="mx-4 mb-3 space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-card p-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {SUBAGENT_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                onClick={() => {
                  setSpawnName(preset.name)
                  setSpawnReadOnly(preset.permission === 'read-only')
                  if (canSpawnWorktree) setSpawnWorktree(preset.id === 'helper')
                  const isEmptyOrPreset =
                    !spawnPrompt.trim() ||
                    SUBAGENT_PRESETS.some((item) => item.prompt && item.prompt === spawnPrompt)
                  if (preset.prompt && isEmptyOrPreset) setSpawnPrompt(preset.prompt)
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <Input
            aria-label="Subagent name"
            placeholder="Subagent name (e.g. Code reviewer)"
            value={spawnName}
            onChange={(event) => setSpawnName(event.target.value)}
            className="h-8 text-xs"
          />
          <Select value={spawnTarget} onValueChange={handleTargetChange}>
            <SelectTrigger aria-label="Subagent harness" className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {targetOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(visibleModels.length > 0 || reasoningOptions.length > 0) && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {visibleModels.length > 0 && (
                <Select value={spawnModel} onValueChange={handleModelChange}>
                  <SelectTrigger aria-label="Subagent model" className="h-8 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_MODEL_VALUE}>
                      Default model{previewHarness.model ? ` (${previewHarness.model})` : ''}
                    </SelectItem>
                    {visibleModels.map((model) => (
                      <SelectItem key={model.id} value={model.id}>
                        {model.name || model.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {reasoningOptions.length > 0 && (
                <Select value={spawnReasoning} onValueChange={setSpawnReasoning}>
                  <SelectTrigger aria-label="Subagent reasoning" className="h-8 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_REASONING_VALUE}>Default reasoning</SelectItem>
                    {reasoningOptions.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.name || option.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
          <Textarea
            aria-label="Subagent prompt"
            placeholder="What should this subagent investigate or build?"
            rows={3}
            value={spawnPrompt}
            onChange={(event) => setSpawnPrompt(event.target.value)}
            className="text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Toggle
                  label="Read-only subagent"
                  checked={spawnReadOnly}
                  onChange={setSpawnReadOnly}
                />
                <span>Read-only</span>
              </label>
              {canSpawnWorktree && (
                <label
                  className="flex items-center gap-2 text-xs text-muted-foreground"
                  title="Creates a separate Git worktree branch so parallel subagents never overwrite your files"
                >
                  <Toggle
                    label="Isolated worktree"
                    checked={spawnWorktree}
                    onChange={setSpawnWorktree}
                  />
                  <span>Isolated worktree</span>
                </label>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={spawning}
                onClick={() => setSpawnOpen(false)}
              >
                {uiText('Cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={spawning || !spawnName.trim() || !spawnPrompt.trim()}
                onClick={() => void launchSubagent()}
              >
                {spawning ? 'Launching…' : 'Launch subagent'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {!director && (activeAgents.size > 0 || canStopRemote) && (
        <Button
          className="mx-4 mb-3"
          variant="outline"
          size="sm"
          disabled={stopping}
          onClick={() => stopAgents()}
        >
          {stopping ? uiText('Stopping…') : uiText('Stop all subagents')}
        </Button>
      )}
      {launchedNotice && (
        <div
          role="status"
          className="mx-4 mb-3 flex items-center gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/70 px-3 py-1.5 text-xs"
        >
          <span className="min-w-0 flex-1 truncate text-foreground">
            Launched <strong className="font-medium">{launchedNotice.name}</strong>
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro"
            onClick={() => {
              const id = launchedNotice.id
              setLaunchedNotice(null)
              host.navigate({ viewId: 'tasks', entityId: id })
            }}
          >
            Open
          </Button>
          <button
            type="button"
            aria-label={uiText('Dismiss')}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            onClick={() => setLaunchedNotice(null)}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mx-4 mb-3 text-xs text-destructive">
          {error}
        </p>
      )}
      {showDetails && !agents.length && !remote.length && (
        <div className="px-4 py-8 text-center text-xs text-muted-foreground">
          <Bot className="mx-auto mb-3 size-5" />
          No subagents yet.
          <p className="mt-2">
            Spawn a parallel reviewer or researcher directly, or let your thread delegate work.
          </p>
          {canManualSpawn && !spawnOpen && (
            <Button size="sm" variant="outline" className="mt-3" onClick={() => setSpawnOpen(true)}>
              Spawn subagent
            </Button>
          )}
        </div>
      )}
      {showDetails &&
        (!!agents.length || !!remote.length) &&
        !visibleAgents.length &&
        !visibleRemote.length && (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            All subagents have finished. Turn off Hide finished to view them.
          </p>
        )}
      <div className="flex-1 px-2" hidden={!showDetails}>
        {visibleBranches.map((branch) => (
          <NestedThreads
            key={branch.key}
            threads={branch.children}
            parent={branch}
            showFinished={!hideFinishedSubagents}
            remoteFacts={remoteFacts}
            acknowledgedFailures={task.acknowledgedSubagentFailures}
            onAcknowledgeFailure={acknowledgeFailure}
          />
        ))}
        {visibleAgents.map((agent, index) => {
          const active = live && activeAgents.has(agent)
          const childId = agent.source === 'dovo' ? (agent.taskId ?? agent.id) : undefined
          const child = childId ? tasksById.get(childId) : undefined
          const owner = ownerByAgent.get(agent)
          const rowKey = `${owner?.id ?? task.id}:${agent.provider}:${agent.id}:${index}`
          const isOpen = Boolean(openKeys[rowKey])
          const access = child && childAccessLabel(child, workspace.agents)
          const attention =
            connected && childId
              ? childAttention(taskThreadInputSummary(snapshot, childId))
              : undefined
          const state =
            !active && agent.status === 'working'
              ? 'Last seen working'
              : agent.queued
                ? 'Queued'
                : agent.status === 'unknown'
                  ? 'Status unavailable'
                  : agent.status
          return (
            <details
              key={rowKey}
              open={isOpen}
              onToggle={(event) => {
                const next = event.currentTarget.open
                setOpenKeys((prev) =>
                  Boolean(prev[rowKey]) === next ? prev : { ...prev, [rowKey]: next },
                )
              }}
              className="group rounded-[var(--radius-control)] px-2 py-2 transition-colors hover:bg-control-hover/65"
            >
              <summary className="flex cursor-pointer list-none items-start gap-2">
                <span
                  className={cn(
                    'mt-1.5 size-1.5 shrink-0 rounded-full',
                    active
                      ? 'bg-primary'
                      : agent.status === 'failed'
                        ? 'bg-destructive'
                        : 'bg-muted-foreground/40',
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="truncate text-xs font-medium"
                      title={child?.title ?? agent.name}
                    >
                      {child?.title ?? agent.name}
                    </span>
                    <span className="ml-auto shrink-0 text-micro tabular-nums text-muted-foreground">
                      {subagentElapsed(
                        active
                          ? agent
                          : {
                              ...agent,
                              status: agent.status === 'working' ? 'unknown' : agent.status,
                            },
                        now,
                      )}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-micro text-muted-foreground">
                    {attention && (
                      <span className="font-medium text-status-warning">
                        {uiText(attention)} ·{' '}
                      </span>
                    )}
                    {agent.queued ? 'Queued' : active ? agent.activity || 'Working' : state}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-micro text-muted-foreground">
                    {[subagentMetadata(agent) || agent.provider, access && uiText(access)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <ChevronRight className="mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
              </summary>
              {isOpen && (
                <div className="ml-3.5 mt-3 space-y-2 break-words text-xs text-muted-foreground">
                  {agent.status === 'failed' &&
                    !task.acknowledgedSubagentFailures?.includes(failureKey(agent)) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={stopping}
                        onClick={() => acknowledgeFailure(failureKey(agent))}
                      >
                        Acknowledge failure
                      </Button>
                    )}
                  {agent.prompt && <p className="whitespace-pre-wrap">{agent.prompt}</p>}
                  {agent.result && (
                    <div className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/60 px-2.5 py-2 text-foreground">
                      <MessageResponse>{agent.result}</MessageResponse>
                    </div>
                  )}
                  {agent.activity && <p className="whitespace-pre-wrap">{agent.activity}</p>}
                  {child && (
                    <ChildThreadName
                      key={child.id}
                      child={child}
                      runtimeId={activeRuntimeId}
                      runtimeIdentity={snapshot?.runtimeId}
                    />
                  )}
                  {child?.delegation?.isolatedWorktree && child.checkoutBranch && (
                    <p className="font-mono text-micro text-muted-foreground">
                      Worktree branch: {child.checkoutBranch}
                      {child.files.length > 0 ? ` · ${child.files.length} changed files` : ''}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {onInsertResult &&
                      !active &&
                      (agent.result?.trim() ||
                        child?.messages
                          .filter((message) => message.role === 'assistant')
                          .at(-1)
                          ?.text.trim()) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            const summary =
                              agent.result?.trim() ||
                              child?.messages
                                .filter((message) => message.role === 'assistant')
                                .at(-1)
                                ?.text.trim() ||
                              ''
                            onInsertResult(
                              formatSubagentHandoff(
                                child?.title ?? agent.name,
                                summary,
                                child?.checkoutBranch,
                              ),
                            )
                          }}
                        >
                          Insert into parent
                        </Button>
                      )}
                    {child?.delegation?.isolatedWorktree && child.checkoutBranch && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          window.dispatchEvent(
                            new CustomEvent('dovo:open-thread-surface', {
                              detail: { taskId: child.id, surface: 'changes' },
                            }),
                          )
                        }}
                      >
                        Review changes
                      </Button>
                    )}
                    {onInsertResult &&
                      !active &&
                      child?.delegation?.isolatedWorktree &&
                      child.checkoutBranch && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            onInsertResult(
                              `Review and apply the relevant changes from subagent "${child.title}" on branch \`${child.checkoutBranch}\` into this checkout.`,
                            )
                          }
                        >
                          Ask parent to apply changes
                        </Button>
                      )}
                    {childId && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => host.navigate({ viewId: 'tasks', entityId: childId })}
                      >
                        Open child thread · {agent.provider}
                      </Button>
                    )}
                  </div>
                  {child && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        !connected ||
                        stopping ||
                        !!child.activeRunId ||
                        child.status === 'running' ||
                        indexed(child, true).length > 0
                      }
                      onClick={() => void completeChild(child)}
                    >
                      {child.archived ? 'Reopen child' : 'Mark completed'}
                    </Button>
                  )}
                  {agent.source !== 'dovo' && owner && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenThread({ taskId: owner.id, agent })}
                    >
                      View native thread · {agent.provider}
                    </Button>
                  )}
                  {agent.status === 'working' && owner && (
                    <WorkerProgressCheck
                      taskId={owner.id}
                      worker={
                        childId
                          ? { kind: 'thread', threadId: childId }
                          : { kind: 'native', agentId: agent.id }
                      }
                      onFollowUp={
                        childId
                          ? () => host.navigate({ viewId: 'tasks', entityId: childId })
                          : undefined
                      }
                    />
                  )}
                  {active &&
                    agent.source !== 'dovo' &&
                    agent.canStopIndividual !== false &&
                    owner && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={stopping}
                        onClick={() => stopAgents(owner, false, agent.id)}
                      >
                        Stop child
                      </Button>
                    )}
                  {active && child?.activeRunId && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={stopping}
                      onClick={() => stopAgents(child, true)}
                    >
                      Stop child
                    </Button>
                  )}
                  <p className="text-micro">
                    {agent.source === 'dovo' ? 'Dovo child agent' : agent.id}
                  </p>
                </div>
              )}
            </details>
          )
        })}
      </div>
      {(dynamicWorkflows.length > 0 || swarms.length > 0 || preservedSubagents.length > 0) && (
        <div className="mt-3 space-y-2 px-4">
          {dynamicWorkflows.map((wf) => (
            <DynamicWorkflowStepCard
              key={wf.id}
              supported={Boolean(snapshot?.dynamicWorkflowsSupported)}
              workflow={wf}
              onApprove={(id) => {
                setError('')
                void request('/api/workflows/dynamic/approve', { id }, Schema.Unknown)
                  .then((res) => {
                    const updated = (res as { workflow?: DynamicWorkflowRun })?.workflow
                    if (updated) {
                      setDynamicWorkflows((prev) =>
                        prev.map((item) => (item.id === updated.id ? updated : item)),
                      )
                    }
                  })
                  .catch((cause) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
              }}
              onResume={(id) => {
                setError('')
                void request('/api/workflows/dynamic/resume', { id }, Schema.Unknown)
                  .then((res) => {
                    const updated = (res as { run?: DynamicWorkflowRun })?.run
                    if (updated) {
                      setDynamicWorkflows((prev) =>
                        prev.map((item) => (item.id === updated.id ? updated : item)),
                      )
                    }
                  })
                  .catch((cause) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
              }}
            />
          ))}
          {swarms.map((swarm) => (
            <SwarmBoardPanel
              key={swarm.id}
              supported={Boolean(snapshot?.swarmsSupported)}
              swarm={swarm}
              onPost={(bodyText) => {
                setError('')
                void request(
                  '/api/swarms/post',
                  { swarmId: swarm.id, author: 'user', body: bodyText },
                  Schema.Unknown,
                )
                  .then((res) => {
                    const updated = (res as { session?: SwarmSession })?.session
                    if (updated) {
                      setSwarms((prev) =>
                        prev.map((item) => (item.id === updated.id ? updated : item)),
                      )
                    }
                  })
                  .catch((cause) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
              }}
              onSwapModel={(memberName, nextModel) => {
                setError('')
                void request(
                  '/api/swarms/swap-model',
                  { swarmId: swarm.id, memberName, model: nextModel },
                  Schema.Unknown,
                )
                  .then((res) => {
                    const updated = (res as { swarm?: SwarmSession })?.swarm
                    if (updated) {
                      setSwarms((prev) =>
                        prev.map((item) => (item.id === updated.id ? updated : item)),
                      )
                    }
                  })
                  .catch((cause) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
              }}
            />
          ))}
          {preservedSubagents.length > 0 && (
            <section className="space-y-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-card/70 p-3 text-xs">
              <div className="font-medium">
                Preserved failed subagents ({preservedSubagents.length})
              </div>
              {preservedSubagents.map((sub) => (
                <div key={sub.subagentId} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    {sub.role}: {sub.failureReason}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setError('')
                      void request(
                        '/api/subagents/preserved',
                        { action: 'resume', subagentId: sub.subagentId },
                        Schema.Unknown,
                      ).catch((cause) =>
                        setError(cause instanceof Error ? cause.message : String(cause)),
                      )
                    }}
                  >
                    {uiText('Resume')}
                  </Button>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
      {(showDetails || !connected) && (
        <footer className="sticky bottom-0 mt-4 flex gap-3 border-t border-border-hairline bg-card px-4 py-3 text-micro text-muted-foreground">
          {showDetails && (
            <>
              <span className={working ? 'text-status-info' : ''}>{working} working</span>
              <span>{agents.length + remote.length} total</span>
              {hidden > 0 && <span>{hidden} hidden</span>}
            </>
          )}
          {!connected && <span className="ml-auto">Offline · saved state</span>}
        </footer>
      )}
    </section>
  )
}
