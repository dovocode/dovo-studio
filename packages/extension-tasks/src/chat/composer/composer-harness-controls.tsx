import { containerSandboxEnabled, taskContainerSandbox } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  taskModelSelectionDifficultySchema,
  decode,
  resolveScopedAgents,
  canChangeTaskCheckout,
  changeTaskModelSelection,
} from '@dovo/protocol'
import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  defaultTaskHarness,
  lockedTaskProvider,
  lockedAcpInstallationId,
  matchesApplicationShortcut,
  resolveTaskAgent,
  taskHarnessSchema,
  updateTask,
  useAppPreferences,
  type Task,
  type TaskHarness,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../../workspace-selector'
import {
  ComposerSettingsControls,
  permissionPolicyUIIssue,
  type ComposerControlSlots,
} from '@dovo/studio-ui'
import { HarnessDialog } from '../../dialogs/harness-dialog'
import { useInlineHarnessHandoff } from './inline-harness-handoff'
import { changeTaskHarness, chooseTaskAgent } from './task-harness-selection'
export const ComposerHarnessControls = memo(function ComposerHarnessControls({
  task,
  disabled,
  directAccess = false,
  renderControls,
  noticeContainer,
}: {
  task: Task
  disabled: boolean
  directAccess?: boolean
  renderControls?: (controls: ComposerControlSlots) => ReactNode
  noticeContainer?: HTMLElement | null
}) {
  const {
    workspaceAgents,
    repository,
    setWorkspace,
    flush,
    defaults,
    pendingBotHarnessSupported,
    threadPendingHarnessSupported,
    permissionPolicySupported,
    smartModelSelectionEnabled,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    workspaceAgents: store.workspace.agents,
    repository: store.workspace.repositories.find((repo) => repo.id === task.repositoryId),
    setWorkspace: store.setWorkspace,
    flush: store.flush,
    defaults: store.snapshot?.defaults,
    pendingBotHarnessSupported: store.snapshot?.pendingBotHarnessSupported === true,
    threadPendingHarnessSupported: store.snapshot?.threadPendingHarnessSupported === true,
    permissionPolicySupported: store.snapshot?.permissionPolicySupported === true,
    smartModelSelectionEnabled: store.snapshot?.smartModelSelectionEnabled === true,
  }))
  const workspaceRef = useWorkspaceLiveRef()
  const agents = useMemo(
    () => resolveScopedAgents(defaults, task.bot ? undefined : repository, workspaceAgents),
    [defaults, repository, workspaceAgents, task.bot],
  )
  const providerLock = lockedTaskProvider(task, agents)
  const canDefer = task.bot ? pendingBotHarnessSupported : threadPendingHarnessSupported
  const handoff = useInlineHarnessHandoff(task, !disabled)
  const installationLock = lockedAcpInstallationId(task, agents)
  const value = useMemo(() => {
    if (task.pendingHarness) return task.pendingHarness.harness
    const resolved = resolveTaskAgent(task, agents)
    return resolved
      ? decode(taskHarnessSchema, resolved)
      : defaultTaskHarness(providerLock ?? 'codex')
  }, [
    task.id,
    task.agentId,
    task.agentOverrides,
    task.harness,
    task.pendingHarness,
    agents,
    providerLock,
  ])
  const [connection, setConnection] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const save = async (change: (current: Task, agents: typeof workspaceAgents) => Task) => {
    if (disabled || task.status === 'running') return false
    setError('')
    try {
      if (!permissionPolicySupported) {
        const nextAgent = resolveTaskAgent(change(task, agents), agents)
        const issue = nextAgent && permissionPolicyUIIssue(nextAgent, false)
        if (issue) throw new Error(issue)
      }
      setWorkspace((w) =>
        updateTask(w, task.id, (t) =>
          change(
            t,
            resolveScopedAgents(
              workspaceRef.current.snapshot?.defaults,
              t.bot ? undefined : w.repositories.find((repo) => repo.id === t.repositoryId),
              w.agents,
            ),
          ),
        ),
      )
      // Apply optimistically and flush this task in the background so rapid model,
      // reasoning, speed, and access changes never stall behind a remote round trip.
      void flush(task.id).catch((flushError: unknown) => setError(String(flushError)))
      return true
    } catch (error) {
      setError(String(error))
      return false
    }
  }
  const apply = async (harness: TaskHarness, standalone = false) => {
    if (disabled || handoff.busy) return false
    const issue = permissionPolicyUIIssue(harness, permissionPolicySupported)
    if (issue) {
      setError(issue)
      return false
    }
    if (
      handoff.available &&
      ((canDefer && (task.status === 'running' || task.pendingHarness)) ||
        harness.provider !== value.provider ||
        (harness.provider === 'acp' &&
          (harness.acpInstallationId ?? '') !== (value.acpInstallationId ?? '')))
    )
      return handoff.choose(harness)
    return save((current, agents) => changeTaskHarness(current, agents, harness, standalone))
  }
  const customAgent = task.agentId ? agents.find((agent) => agent.id === task.agentId) : undefined
  const locked = disabled || handoff.busy || (!canDefer && task.status === 'running')
  const { shortcutOverrides } = useAppPreferences()
  const applyRef = useRef(apply)
  applyRef.current = apply
  const valueRef = useRef(value)
  valueRef.current = value
  useEffect(() => {
    if (locked) return
    const efforts = ['low', 'medium', 'high', 'xhigh'] as const
    const onKeyDown = (event: KeyboardEvent) => {
      const decrease = matchesApplicationShortcut(event, 'decreaseReasoning', shortcutOverrides)
      const increase =
        !decrease && matchesApplicationShortcut(event, 'increaseReasoning', shortcutOverrides)
      if (!decrease && !increase) return
      event.preventDefault()
      const current = valueRef.current.reasoning ?? 'medium'
      const currentIndex = efforts.indexOf(current as (typeof efforts)[number])
      const baseIndex = currentIndex === -1 ? 1 : currentIndex
      const nextIndex = decrease
        ? Math.max(0, baseIndex - 1)
        : Math.min(efforts.length - 1, baseIndex + 1)
      const nextEffort = efforts[nextIndex]
      if (nextEffort && nextEffort !== valueRef.current.reasoning) {
        void applyRef.current({ ...valueRef.current, reasoning: nextEffort })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [locked, shortcutOverrides])
  return (
    <>
      <ComposerSettingsControls
        taskId={task.id}
        directAccess={directAccess}
        renderControls={renderControls}
        automaticModesEnabled={smartModelSelectionEnabled}
        modelSelection={task.modelSelection}
        modelSelectionDifficulty={task.modelSelectionDifficulty}
        onSelectDifficulty={(reasoning) =>
          save((current) => ({
            ...current,
            modelSelectionDifficulty: decode(taskModelSelectionDifficultySchema, reasoning),
          }))
        }
        onSelectMode={
          !task.bot && canChangeTaskCheckout(task) && !task.delegation
            ? (mode) =>
                save((current) =>
                  changeTaskModelSelection(
                    current,
                    mode,
                    current.bot
                      ? undefined
                      : workspaceRef.current.workspace.repositories.find(
                          (repo) => repo.id === current.repositoryId,
                        ),
                    workspaceRef.current.snapshot?.defaults,
                  ),
                )
            : undefined
        }
        repositoryId={task.bot ? undefined : task.repositoryId}
        sandboxed={containerSandboxEnabled(taskContainerSandbox(task, defaults, repository))}
        agents={agents}
        selectedAgent={customAgent}
        value={value}
        lockedProvider={handoff.available ? undefined : providerLock}
        lockedInstallationId={handoff.available ? undefined : installationLock}
        disabled={locked}
        onChange={apply}
        onSelectAgent={(agentId) => {
          const agent = agents.find((entry) => entry.id === agentId)
          return agent &&
            handoff.available &&
            ((canDefer && (task.status === 'running' || task.pendingHarness)) ||
              agent.provider !== value.provider ||
              (agent.provider === 'acp' &&
                (agent.acpInstallationId ?? '') !== (value.acpInstallationId ?? '')))
            ? apply(decode(taskHarnessSchema, agent), true)
            : save((current, agents) => chooseTaskAgent(current, agents, agentId))
        }}
        onUseHarness={(harness) => apply(harness, true)}
        onConfigure={() => setConnection(true)}
      />
      {(() => {
        const feedback = (
          <>
            {handoff.notice}
            {error && (
              <p role="alert" className="w-full text-xs text-destructive">
                {error}
              </p>
            )}
          </>
        )
        return noticeContainer ? createPortal(feedback, noticeContainer) : feedback
      })()}
      {connection && <HarnessDialog task={task} onClose={() => setConnection(false)} />}
    </>
  )
})
