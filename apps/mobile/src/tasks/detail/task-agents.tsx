import { ChildThreadName } from './child-thread-name'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { TaskWorkflows } from './task-workflows'
import {
  buildThreadTree,
  containerSandboxEnabled,
  defaultTaskHarness,
  isDirector,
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
  type TaskHarness,
} from '@dovo/protocol'
import { Effect, Schema } from 'effect'
import { NestedThreads } from '../list/nested-threads'
import { useNavigation } from '../../shell/navigation'
import { taskHref, type OpenThreadInInspector } from '../../shell/task-route'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Sheet } from '../../ui/layout/sheet'
import { useForegroundInterval, useScreenActive } from '../../runtime/state/app-active'
import { usePowerConstrained } from '../../runtime/state/power'
import { useApplicationState } from '../../runtime/state/application-state'
import { Alert, View, Pressable } from 'react-native'
import { AppFlatList as FlatList } from '../../ui/layout/scroll'
import { designTokens } from '@dovo/design'
import {
  subagentElapsed,
  subagentListStatus,
  subagentMetadata,
  indexTaskSubagents,
  pullStatusLabel,
  taskFamilyRunToken,
  terminalScreenSchema,
  responses,
  type Task,
  type Subagent,
} from '@dovo/protocol'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { useModelCatalog } from '../../agents/use-model-catalog'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import {
  sameRuntimeFields,
  useRuntimeSelector,
  type Runtime,
} from '../../runtime/connection/provider'
import { Field } from '../../ui/controls/field'
import {
  useMobilePreferences,
  updateMobilePreferences,
} from '../../runtime/preferences/app-preferences'
import { useAction } from '../../ui/controls/use-action'
import { Switch } from '../../ui/controls/switch'
import { Icon } from '../../ui/controls/icon'
import { CodeText, CodeWell } from '../../ui/content/code-well'
import {
  agentRows,
  childAccessLabel,
  childAttention,
  remoteChildFacts,
  withRemoteFacts,
} from './agent-rows'
import { CaptainCrewPanel } from '../captains/captain-crew-panel'

const selectMobileTaskAgentsRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  profile: runtime.profile,
  snapshot: runtime.snapshot,
  callEffect: runtime.callEffect,
})
const manualSpawnResponseSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  status: Schema.String,
})
const MOBILE_SUBAGENT_PRESETS = [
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

const MOBILE_SUBAGENT_PROVIDERS = [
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

const providerLabel = (provider: string) =>
  MOBILE_SUBAGENT_PROVIDERS.some((known) => known === provider)
    ? providerDisplayName(provider as (typeof MOBILE_SUBAGENT_PROVIDERS)[number])
    : provider

export function TaskAgents({
  task,
  onOpenThread,
  onOpenChild,
  onSelectDecision,
}: {
  task: Task
  onOpenThread: (thread: { taskId: string; agent: Subagent }) => void
  onOpenChild?: OpenThreadInInspector
  onSelectDecision?: (decisionKeyOrThreadId: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles, typography } = useTheme()

  const { connected, profile, snapshot, callEffect } = useRuntimeSelector(
    selectMobileTaskAgentsRuntime,
    sameRuntimeFields,
  )
  const { hideFinishedSubagents } = useMobilePreferences()
  const { navigate } = useNavigation()
  const [now, setNow] = useApplicationState(Date.now)
  const [expanded, setExpanded] = useApplicationState<string | null>(null)
  const [spawnOpen, setSpawnOpen] = useApplicationState(false)
  const [spawnName, setSpawnName] = useApplicationState('Code reviewer')
  const [spawnPrompt, setSpawnPrompt] = useApplicationState('')
  const [spawnTarget, setSpawnTarget] = useApplicationState('inherit')
  const [spawnModel, setSpawnModel] = useApplicationState('')
  const [spawnReasoning, setSpawnReasoning] = useApplicationState('')
  const [spawnReadOnly, setSpawnReadOnly] = useApplicationState(true)
  const [spawnWorktree, setSpawnWorktree] = useApplicationState(false)
  const spawnAction = useAction()
  const canManualSpawn =
    connected && snapshot?.manualSubagentSpawnSupported === true && !task.archived && !task.replica
  const taskRepo = (snapshot?.workspace.repositories ?? []).find(
    (repository) => repository.id === task.repositoryId,
  )
  const canSpawnWorktree =
    snapshot?.localSubagentWorktreeSupported === true && !!taskRepo && !taskRepo.kind
  const scopedAgents = useMemo(
    () =>
      resolveScopedAgents(
        snapshot?.defaults,
        task.bot ? undefined : taskRepo,
        snapshot?.workspace.agents ?? [],
      ),
    [snapshot?.defaults, task.bot, taskRepo, snapshot?.workspace.agents],
  )
  const availability = useHarnessAvailability(
    task.repositoryId,
    scopedAgents,
    containerSandboxEnabled(taskContainerSandbox(task, snapshot?.defaults, taskRepo)),
    undefined,
    spawnOpen && canManualSpawn,
  )
  const targetOptions = useMemo(() => {
    const items: Array<{ value: string; label: string }> = [{ value: 'inherit', label: 'Same' }]
    const seen = new Set<string>(['inherit'])
    for (const agent of scopedAgents) {
      const value = `agent:${agent.id}`
      if (seen.has(value)) continue
      if (availability.available.size > 0 && !availability.available.has(value)) continue
      seen.add(value)
      items.push({ value, label: agent.name })
    }
    for (const provider of MOBILE_SUBAGENT_PROVIDERS) {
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
    return resolveTaskAgent(task, snapshot?.workspace.agents ?? []) ?? defaultTaskHarness('codex')
  }, [spawnTarget, scopedAgents, task, snapshot?.workspace.agents])
  const { catalog: spawnCatalog } = useModelCatalog(previewHarness, spawnOpen && canManualSpawn)
  const visibleModels = useMemo(
    () => (spawnCatalog?.models ?? []).filter((item) => !item.hidden),
    [spawnCatalog],
  )
  const selectedModelEntry = useMemo(
    () => visibleModels.find((item) => item.id === (spawnModel.trim() || previewHarness.model)),
    [visibleModels, spawnModel, previewHarness.model],
  )
  const reasoningOptions = useMemo(
    () => selectedModelEntry?.reasoning ?? spawnCatalog?.reasoning ?? [],
    [selectedModelEntry, spawnCatalog],
  )
  useEffect(() => {
    if (spawnReasoning && !reasoningOptions.some((option) => option.id === spawnReasoning)) {
      setSpawnReasoning('')
    }
  }, [reasoningOptions, spawnReasoning, setSpawnReasoning])
  const handleTargetChange = (nextTarget: string) => {
    setSpawnTarget(nextTarget)
    setSpawnModel('')
    setSpawnReasoning('')
  }
  const handleModelChange = (nextModel: string) => {
    setSpawnModel(nextModel)
    const nextEntry = visibleModels.find(
      (item) => item.id === (nextModel.trim() || previewHarness.model),
    )
    const nextReasoningOptions = nextEntry?.reasoning ?? spawnCatalog?.reasoning ?? []
    if (spawnReasoning && !nextReasoningOptions.some((option) => option.id === spawnReasoning)) {
      setSpawnReasoning('')
    }
  }
  const indexed = useMemo(
    () => indexTaskSubagents(snapshot?.workspace.tasks ?? []),
    [snapshot?.workspace.tasks],
  )
  const cancellation = useAction()
  const tree = useMemo(() => {
    const repoMap = new Map(
      (snapshot?.workspace.repositories ?? []).map((repository) => [repository.id, repository]),
    )
    return buildThreadTree(
      (snapshot?.workspace.tasks ?? []).map((item) => {
        const repository = repoMap.get(item.repositoryId)
        return {
          key: JSON.stringify([profile?.id ?? null, item.id]),
          task: item,
          needsInput: false,
          projectName:
            repository?.kind === 'scratch' ? 'No Project' : (repository?.name ?? 'No Project'),
          source: {
            runtimeId: profile?.id ?? null,
            name: profile?.name ?? 'This computer',
            online: connected,
            snapshot,
          },
        }
      }),
    )
  }, [
    snapshot?.workspace.tasks,
    snapshot?.workspace.repositories,
    snapshot?.runtimeId,
    profile,
    connected,
  ])
  const thread = tree.nodes.get(JSON.stringify([profile?.id ?? null, task.id]))
  const agents = indexed(task)
  const workspaceTasks = snapshot?.workspace.tasks
  const { tasksById, ownerByAgent } = useMemo(() => {
    const byId = new Map<string, Task>()
    const byAgent = new WeakMap<Subagent, Task>()
    for (const item of workspaceTasks ?? []) {
      byId.set(item.id, item)
      for (const record of item.subagents ?? []) byAgent.set(record, item)
    }
    return { tasksById: byId, ownerByAgent: byAgent }
  }, [workspaceTasks])
  const remoteFacts = useMemo(
    () =>
      remoteChildFacts(
        workspaceTasks ?? [],
        profile?.id ?? null,
        snapshot?.subagentPermissionMetadataSupported === true,
      ),
    [workspaceTasks, profile?.id, snapshot?.subagentPermissionMetadataSupported],
  )
  const { remote, visibleBranches, visibleRemote } = useMemo(() => {
    const listed = new Set(
      [
        task.id,
        ...agents
          .filter((agent) => agent.source === 'dovo')
          .map((agent) => agent.taskId ?? agent.id),
      ].map((id) => JSON.stringify([profile?.id ?? null, id])),
    )
    const nextBranches = thread ? unlistedThreadBranches(thread, listed) : []
    const nextRemote = nextBranches.flatMap((branch) => threadDescendants(branch.children))
    const nextVisibleBranches = nextBranches.map((branch) => ({
      ...branch,
      children: withRemoteFacts(
        visibleThreadChildren(
          branch.children,
          hideFinishedSubagents,
          task.acknowledgedSubagentFailures,
        ),
        remoteFacts,
        uiText,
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
    profile?.id,
    thread,
    hideFinishedSubagents,
    remoteFacts,
    uiText,
  ])
  const failureKey = useCallback(
    (agent: Subagent) => {
      const child = agent.source === 'dovo' ? tasksById.get(agent.taskId ?? agent.id) : undefined
      return child
        ? threadFailureKey(
            snapshot?.runtimeId ?? profile?.id ?? null,
            child.id,
            taskFailureVersion(child),
          )
        : nativeFailureKey(ownerByAgent.get(agent)?.id ?? task.id, agent)
    },
    [tasksById, ownerByAgent, snapshot?.runtimeId, profile?.id, task.id],
  )
  const attentionFor = useCallback(
    (agent: Subagent) =>
      connected
        ? childAttention(taskThreadInputSummary(snapshot, agent.taskId ?? agent.id))
        : undefined,
    [connected, snapshot],
  )
  const visibleAgents = useMemo(
    () =>
      agentRows(
        agents.filter((agent) =>
          subagentVisible(
            agent,
            hideFinishedSubagents,
            task.acknowledgedSubagentFailures?.includes(failureKey(agent)),
          ),
        ),
        (agent) => ownerByAgent.get(agent)?.id,
        attentionFor,
      ),
    [
      agents,
      hideFinishedSubagents,
      task.acknowledgedSubagentFailures,
      failureKey,
      ownerByAgent,
      attentionFor,
    ],
  )
  const activeTerminals = useMemo(
    () => (snapshot?.terminals ?? []).filter((term) => term.taskId === task.id && !term.exited),
    [snapshot?.terminals, task.id],
  )
  const watchedPulls = useMemo(() => {
    const entries = task.pullStatuses?.length
      ? task.pullStatuses
      : task.pullStatus
        ? [task.pullStatus]
        : []
    const rank = (status: NonNullable<Task['pullStatus']>) =>
      status.state === 'open' && status.checks === 'failed'
        ? 0
        : status.state === 'open' && status.checks === 'pending'
          ? 1
          : status.state === 'open'
            ? 2
            : 3
    return [...entries].sort((a, b) => rank(a) - rank(b))
  }, [task.pullStatuses, task.pullStatus])
  const [commandTails, setCommandTails] = useApplicationState<Record<string, string>>({})
  const [commandTailErrors, setCommandTailErrors] = useApplicationState<Record<string, string>>({})
  const tailRequestsRef = useRef(new Map<string, number>())
  const loadCommandTail = (terminalId: string) => {
    if (!connected || !snapshot?.terminalScreenSupported) return
    const nextGen = (tailRequestsRef.current.get(terminalId) ?? 0) + 1
    tailRequestsRef.current.set(terminalId, nextGen)
    setCommandTailErrors((current) =>
      current[terminalId] ? { ...current, [terminalId]: '' } : current,
    )
    void Effect.runPromise(
      callEffect('/api/terminals/screen', { id: terminalId, lines: 24 }, terminalScreenSchema),
    )
      .then((screen) => {
        if (tailRequestsRef.current.get(terminalId) !== nextGen) return
        const tail = screen.text
          .split('\n')
          .map((line) => line.trimEnd())
          .filter((line) => line.length > 0)
          .slice(-12)
          .join('\n')
        setCommandTails((current) => ({ ...current, [terminalId]: tail || '(no output yet)' }))
      })
      .catch((cause) => {
        if (tailRequestsRef.current.get(terminalId) !== nextGen) return
        const message = cause instanceof Error ? cause.message : String(cause)
        setCommandTailErrors((current) => ({ ...current, [terminalId]: message }))
      })
  }
  const hidden = agents.length - visibleAgents.length + remote.length - visibleRemote.length
  const activeAgents = useMemo(
    () => new Set(connected ? indexed(task, true) : []),
    [connected, indexed, task],
  )
  const canStopRemote = useMemo(() => {
    if (!connected || !workspaceTasks?.length) return false
    const family = taskFamilyIds(workspaceTasks, task.id)
    return workspaceTasks.some(
      (item) =>
        family.has(item.id) &&
        item.threadWatches?.some(
          (watch) =>
            watch.delegated && !watch.stopRequested && watch.snapshot?.phase !== 'completed',
        ),
    )
  }, [connected, workspaceTasks, task.id])
  const acknowledgeFailure = useCallback(
    (key: string) =>
      cancellation.act(() =>
        callEffect('/api/tasks/acknowledge-subagent-failure', { id: task.id, key }, responses.ok),
      ),
    [cancellation, callEffect, task.id],
  )
  const screenActive = useScreenActive()
  const powerConstrained = usePowerConstrained()
  const live = connected
  const working =
    activeAgents.size +
    remote.filter((child) => child.online && !child.paused && child.phase === 'running').length
  useForegroundInterval(
    () => setNow(Date.now()),
    !working || !screenActive ? null : powerConstrained ? 15_000 : 1000,
  )
  const listHeader = (
    <>
      <TaskWorkflows task={task} onOpenThread={onOpenThread} onOpenChild={onOpenChild} />
      <CaptainCrewPanel task={task} onSelectDecision={onSelectDecision} />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 12,
        }}
      >
        <Text accessibilityRole="header" style={styles.caption}>
          <InterfaceText>{isDirector(task) ? 'Crew' : 'Agents'}</InterfaceText>
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {canManualSpawn && (
            <Action secondary label={uiText('Add')} onPress={() => setSpawnOpen(!spawnOpen)} />
          )}
          <Text style={[styles.muted, { fontSize: 12 }]}>
            <InterfaceText>{'Hide finished'}</InterfaceText>
          </Text>
          <Switch
            accessibilityLabel={uiText('Hide finished')}
            value={hideFinishedSubagents}
            onValueChange={(hideFinishedSubagents) =>
              updateMobilePreferences({ hideFinishedSubagents })
            }
          />
        </View>
      </View>
      {canManualSpawn && spawnOpen && (
        <Sheet
          title={uiText('Add subagent')}
          busy={spawnAction.busy}
          onClose={() => setSpawnOpen(false)}
        >
          <View style={{ padding: 16, gap: 12 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {MOBILE_SUBAGENT_PRESETS.map((preset) => (
                <Action
                  key={preset.id}
                  compact
                  secondary
                  label={uiText(preset.label)}
                  onPress={() => {
                    setSpawnName(preset.name)
                    setSpawnReadOnly(preset.permission === 'read-only')
                    if (canSpawnWorktree) setSpawnWorktree(preset.id === 'helper')
                    const isEmptyOrPreset =
                      !spawnPrompt.trim() ||
                      MOBILE_SUBAGENT_PRESETS.some(
                        (item) => item.prompt && item.prompt === spawnPrompt,
                      )
                    if (preset.prompt && isEmptyOrPreset) setSpawnPrompt(preset.prompt)
                  }}
                />
              ))}
            </View>
            <Field
              label={uiText('Name')}
              value={spawnName}
              editable={!spawnAction.busy}
              onChangeText={setSpawnName}
            />
            <Choice
              label={uiText('Harness / Agent')}
              value={spawnTarget}
              disabled={spawnAction.busy}
              items={targetOptions.map((option) => ({
                id: option.value,
                name: option.label,
              }))}
              onChange={handleTargetChange}
            />
            {visibleModels.length > 0 ? (
              <Choice
                label={uiText('Model')}
                value={spawnModel}
                disabled={spawnAction.busy}
                items={[
                  { id: '', name: uiText('Default model') },
                  ...visibleModels.map((model) => ({
                    id: model.id,
                    name: model.name || model.id,
                  })),
                ]}
                onChange={handleModelChange}
              />
            ) : (
              <Field
                label={uiText('Model (optional)')}
                placeholder={uiText('Default model')}
                value={spawnModel}
                editable={!spawnAction.busy}
                onChangeText={handleModelChange}
              />
            )}
            {reasoningOptions.length > 0 && (
              <Choice
                label={uiText('Reasoning')}
                value={spawnReasoning}
                disabled={spawnAction.busy}
                items={[
                  { id: '', name: uiText('Default') },
                  ...reasoningOptions.map((option) => ({
                    id: option.id,
                    name: option.name || option.id,
                  })),
                ]}
                onChange={setSpawnReasoning}
              />
            )}
            <Field
              label={uiText('Prompt')}
              value={spawnPrompt}
              editable={!spawnAction.busy}
              multiline
              onChangeText={setSpawnPrompt}
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={styles.muted}>
                <InterfaceText>{'Read only'}</InterfaceText>
              </Text>
              <Switch
                accessibilityLabel={uiText('Read only')}
                value={spawnReadOnly}
                onValueChange={setSpawnReadOnly}
              />
            </View>
            {canSpawnWorktree && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={styles.muted}>
                  <InterfaceText>{'Worktree'}</InterfaceText>
                </Text>
                <Switch
                  accessibilityLabel={uiText('Worktree')}
                  value={spawnWorktree}
                  onValueChange={setSpawnWorktree}
                />
              </View>
            )}
            {!!spawnAction.error && (
              <Text style={{ color: colors.error }}>{spawnAction.error}</Text>
            )}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Action
                secondary
                label={uiText('Cancel')}
                disabled={spawnAction.busy}
                onPress={() => setSpawnOpen(false)}
              />
              <Action
                label={uiText('Start')}
                disabled={spawnAction.busy || !spawnName.trim() || !spawnPrompt.trim()}
                onPress={() =>
                  spawnAction.act(() =>
                    callEffect(
                      '/api/tasks/subagent-spawn',
                      {
                        taskId: task.id,
                        name: spawnName.trim(),
                        prompt: spawnPrompt.trim(),
                        ...(spawnTarget.startsWith('agent:')
                          ? { agentId: spawnTarget.slice('agent:'.length) }
                          : spawnTarget.startsWith('harness:')
                            ? { provider: spawnTarget.slice('harness:'.length) }
                            : {}),
                        ...(spawnModel.trim() ? { model: spawnModel.trim() } : {}),
                        ...(spawnReasoning.trim() ? { reasoning: spawnReasoning.trim() } : {}),
                        ...(spawnReadOnly ? { permission: 'read-only' } : {}),
                        ...(canSpawnWorktree && spawnWorktree ? { execution: 'worktree' } : {}),
                      },
                      manualSpawnResponseSchema,
                    ).pipe(
                      Effect.tap(() =>
                        Effect.sync(() => {
                          setSpawnPrompt('')
                          setSpawnOpen(false)
                        }),
                      ),
                    ),
                  )
                }
              />
            </View>
          </View>
        </Sheet>
      )}
      {(activeAgents.size > 0 || canStopRemote) && (
        <Action
          secondary
          label={cancellation.busy ? uiText('Stopping…') : uiText('Stop all subagents')}
          disabled={cancellation.busy}
          onPress={() =>
            Alert.alert(
              uiText('Stop all subagents in {thread}?', { thread: task.title }),
              uiText(
                'This stops child agents and their descendants and clears pending subagent messages.',
              ),
              [
                { text: uiText('Cancel'), style: 'cancel' },
                {
                  text: uiText('Stop all subagents'),
                  style: 'destructive',
                  onPress: () =>
                    cancellation.act(() =>
                      callEffect(
                        '/api/tasks/stop-agents',
                        {
                          id: task.id,
                          runToken: taskFamilyRunToken(snapshot?.workspace.tasks ?? [], task.id),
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
      {!!cancellation.error && <Text style={{ color: colors.error }}>{cancellation.error}</Text>}
      {!agents.length && !remote.length && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'No subagents yet. Agents spawned by a supported harness appear here as they work.'}
          </InterfaceText>
        </Text>
      )}
      {(!!agents.length || !!remote.length) && !visibleAgents.length && !visibleRemote.length && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'All subagents have finished. Turn off Hide finished to view them.'}
          </InterfaceText>
        </Text>
      )}
      {visibleBranches.map((branch) => (
        <NestedThreads
          key={branch.key}
          thread={branch}
          disabled={cancellation.busy}
          acknowledgedFailures={task.acknowledgedSubagentFailures}
          onAcknowledgeFailure={acknowledgeFailure}
          onOpenChild={onOpenChild}
        />
      ))}
    </>
  )
  const listFooter =
    activeTerminals.length > 0 || watchedPulls.length > 0 ? (
      <>
        {activeTerminals.length > 0 && (
          <View style={{ gap: 8, paddingTop: 20 }}>
            <Text accessibilityRole="header" style={styles.caption}>
              {uiText('Background commands ({value0})', { value0: activeTerminals.length })}
            </Text>
            {activeTerminals.map((term) => (
              <View key={term.id} style={{ gap: 6 }}>
                <View
                  style={{
                    minHeight: designTokens.touchTarget,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <Icon name="terminal" size={16} color={colors.muted} />
                  <Text style={{ flex: 1, fontSize: 15, lineHeight: 20 }} numberOfLines={1}>
                    {term.title}
                  </Text>
                  {connected && snapshot?.terminalScreenSupported && (
                    <Action
                      secondary
                      label={commandTails[term.id] ? uiText('Refresh tail') : uiText('Show tail')}
                      onPress={() => loadCommandTail(term.id)}
                    />
                  )}
                </View>
                {!!commandTailErrors[term.id] && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[styles.error, { flex: 1, fontSize: 12 }]}>
                      {commandTailErrors[term.id]}
                    </Text>
                    <Action
                      secondary
                      label={uiText('Retry')}
                      onPress={() => loadCommandTail(term.id)}
                    />
                  </View>
                )}
                {!!commandTails[term.id] && (
                  <CodeWell on="canvas">
                    <CodeText>{commandTails[term.id]}</CodeText>
                  </CodeWell>
                )}
              </View>
            ))}
          </View>
        )}
        {watchedPulls.length > 0 && (
          <View style={{ gap: 8, paddingTop: 20 }}>
            <Text accessibilityRole="header" style={styles.caption}>
              {uiText('Watched pull requests ({value0})', { value0: watchedPulls.length })}
            </Text>
            {watchedPulls.map((pr) => (
              <View
                key={pr.url}
                style={{ minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              >
                <Icon
                  name="pulls"
                  size={16}
                  color={pr.checks === 'failed' ? colors.error : colors.muted}
                />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 15,
                    lineHeight: 20,
                    color: pr.checks === 'failed' ? colors.error : colors.text,
                  }}
                  numberOfLines={1}
                >
                  {pullStatusLabel(pr)}
                </Text>
              </View>
            ))}
          </View>
        )}
      </>
    ) : undefined
  const renderAgentItem = useCallback(
    ({ item: { agent, depth } }: { item: (typeof visibleAgents)[number] }) => {
      const owner = ownerByAgent.get(agent)
      const key = JSON.stringify([owner?.id, agent.provider, agent.id])
      const open = expanded === key
      const active = live && activeAgents.has(agent)
      const childId = agent.source === 'dovo' ? (agent.taskId ?? agent.id) : undefined
      const child = childId ? tasksById.get(childId) : undefined
      const status = uiText(subagentListStatus(agent, active))
      const access = child && childAccessLabel(child, snapshot?.workspace.agents ?? [])
      const attention = childId ? attentionFor(agent) : undefined
      return (
        <View style={{ paddingLeft: Math.min(depth, 4) * 16 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => setExpanded(open ? null : key)}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              // The fill reaches past the text so rows stay aligned with the headings.
              marginHorizontal: -8,
              paddingHorizontal: 8,
              paddingVertical: 10,
              borderRadius: designTokens.radius.control,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <View
              style={{
                alignSelf: 'flex-start',
                marginTop: 6,
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: active
                  ? colors.accent
                  : agent.status === 'failed'
                    ? colors.error
                    : colors.muted,
              }}
            />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text
                  numberOfLines={1}
                  style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '600' }}
                >
                  {child?.title ?? agent.name}
                </Text>
                <Text style={[styles.muted, { fontSize: 12, fontVariant: ['tabular-nums'] }]}>
                  {subagentElapsed(
                    active
                      ? agent
                      : {
                          ...agent,
                          status: agent.status === 'working' ? 'unknown' : agent.status,
                        },
                    now,
                  )}
                </Text>
              </View>
              <Text
                numberOfLines={open ? undefined : 1}
                style={[styles.muted, agent.status === 'failed' && { color: colors.error }]}
              >
                {attention && (
                  <Text style={{ color: colors.warning, fontWeight: '600' }}>
                    {`${uiText(attention)} · `}
                  </Text>
                )}
                {active && !agent.queued ? agent.activity || status : status}
              </Text>
              <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                {[
                  subagentMetadata(agent) || providerLabel(agent.provider),
                  access && uiText(access),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <Icon name={open ? 'down' : 'next'} size={14} color={colors.muted} />
          </Pressable>
          {open && (
            <View
              style={{
                gap: 8,
                paddingLeft: 18,
                paddingBottom: 12,
              }}
            >
              {agent.status === 'failed' &&
                !task.acknowledgedSubagentFailures?.includes(failureKey(agent)) && (
                  <Action
                    secondary
                    label={uiText('Acknowledge failure')}
                    disabled={cancellation.busy}
                    onPress={() => acknowledgeFailure(failureKey(agent))}
                  />
                )}
              {!!agent.prompt && (
                <Text selectable style={styles.muted}>
                  {agent.prompt}
                </Text>
              )}
              {!!agent.result && (
                <Text selectable style={styles.muted}>
                  {agent.result}
                </Text>
              )}
              {!active && !!agent.activity && (
                <Text selectable style={styles.muted}>
                  {agent.activity}
                </Text>
              )}
              {child && (
                <ChildThreadName
                  key={child.id}
                  child={child}
                  runtimeId={profile?.id ?? null}
                  runtimeIdentity={snapshot?.runtimeId}
                />
              )}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 }}>
                {childId && (
                  <Action
                    secondary
                    label={uiText('Open child thread · {value0}', { value0: agent.provider })}
                    onPress={() => {
                      if (
                        profile &&
                        onOpenChild?.(
                          taskHref(profile.id, childId, undefined, undefined, snapshot?.runtimeId),
                        )
                      )
                        return
                      navigate('tasks', childId, profile?.id)
                    }}
                  />
                )}
                {agent.source !== 'dovo' && owner && (
                  <Action
                    secondary
                    label={uiText('View native thread · {value0}', { value0: agent.provider })}
                    onPress={() => onOpenThread({ taskId: owner.id, agent })}
                  />
                )}
                {active &&
                  agent.source !== 'dovo' &&
                  agent.canStopIndividual !== false &&
                  owner && (
                    <Action
                      secondary
                      label={uiText('Stop child')}
                      disabled={cancellation.busy}
                      onPress={() =>
                        cancellation.act(() =>
                          callEffect(
                            '/api/tasks/stop-agents',
                            {
                              id: owner.id,
                              childId: agent.id,
                              runToken: taskFamilyRunToken(
                                snapshot?.workspace.tasks ?? [],
                                owner.id,
                              ),
                            },
                            responses.ok,
                          ),
                        )
                      }
                    />
                  )}
                {active && child?.activeRunId && (
                  <Action
                    secondary
                    label={uiText('Stop child')}
                    disabled={cancellation.busy}
                    onPress={() =>
                      cancellation.act(() =>
                        callEffect(
                          '/api/tasks/cancel',
                          {
                            id: child.id,
                            runId: child.activeRunId,
                          },
                          responses.ok,
                        ),
                      )
                    }
                  />
                )}
              </View>
              <Text
                selectable
                style={[
                  styles.muted,
                  { fontSize: 12, lineHeight: 16 },
                  agent.source !== 'dovo' && {
                    fontFamily: typography?.monospaceFontFamily,
                  },
                ]}
              >
                {agent.source === 'dovo' ? uiText('Dovo child agent') : agent.id}
              </Text>
            </View>
          )}
        </View>
      )
    },
    [
      ownerByAgent,
      expanded,
      live,
      activeAgents,
      tasksById,
      uiText,
      snapshot,
      attentionFor,
      colors,
      styles.muted,
      now,
      task.acknowledgedSubagentFailures,
      failureKey,
      cancellation,
      acknowledgeFailure,
      profile,
      onOpenChild,
      navigate,
      onOpenThread,
      callEffect,
      typography?.monospaceFontFamily,
    ],
  )
  return (
    <View
      style={{
        flex: 1,
      }}
    >
      <FlatList
        data={visibleAgents}
        keyExtractor={({ agent }) =>
          JSON.stringify([ownerByAgent.get(agent)?.id, agent.provider, agent.id])
        }
        renderItem={renderAgentItem}
        ListHeaderComponent={listHeader}
        ListFooterComponent={listFooter}
        initialNumToRender={16}
        maxToRenderPerBatch={12}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          padding: 16,
          gap: 4,
        }}
      />
      <Text
        style={[
          styles.muted,
          {
            padding: 16,
            borderTopWidth: 0.5,
            borderTopColor: colors.border,
          },
        ]}
      >
        <InterfaceText
          values={{
            value0: working,
            value1: agents.length + remote.length,
            value2: hidden > 0 ? uiText(' · {value0} hidden', { value0: hidden }) : '',
            value3: !connected ? uiText(' · Offline · saved state') : '',
          }}
        >
          {'{value0} working · {value1} total{value2}{value3}'}
        </InterfaceText>
      </Text>
    </View>
  )
}
