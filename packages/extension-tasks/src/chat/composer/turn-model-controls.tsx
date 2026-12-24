import {
  agentTurnSettings,
  applyTurnSettings,
  resolveScopedAgents,
  type Agent,
  type TurnSettings,
  type TaskHarness,
} from '@dovo/protocol'
import {
  Button,
  ComposerSettingsControls,
  permissionPolicyUIIssue,
  type ComposerControlSlots,
} from '@dovo/studio-ui'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { useCallback, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { HarnessDialog } from '../../dialogs/harness-dialog'
import type { Task } from '@dovo/protocol'
import { useInlineHarnessHandoff } from './inline-harness-handoff'

/** Edits next-message settings and offers an explicit handoff when changing harnesses. */
export function TurnModelControls({
  agent,
  value,
  onChange,
  disabled,
  task,
  directAccess = false,
  renderControls,
  allowHandoff = true,
  noticeContainer,
}: {
  agent: Agent
  value?: TurnSettings | null
  onChange: (value: TurnSettings | null) => void
  disabled?: boolean
  task: Task
  directAccess?: boolean
  renderControls?: (controls: ComposerControlSlots) => ReactNode
  allowHandoff?: boolean
  noticeContainer?: HTMLElement | null
}) {
  const selectTurnModelWorkspace = useCallback(
    (state: WorkspaceContextValue) => ({
      repository: state.workspace.repositories.find((repo) => repo.id === task.repositoryId),
      workspaceAgents: state.workspace.agents,
      defaults: state.snapshot?.defaults,
      full: state.snapshot?.fullTurnSettingsSupported === true,
      permissionPolicySupported: state.snapshot?.permissionPolicySupported === true,
    }),
    [task.repositoryId],
  )
  const { repository, workspaceAgents, defaults, full, permissionPolicySupported } =
    useSelectedWorkspace(selectTurnModelWorkspace)
  const [configure, setConfigure] = useState(false)
  const [error, setError] = useState('')
  const handoff = useInlineHarnessHandoff(
    value ? { ...task, draftTurnSettings: task.draftTurnSettings ?? value } : task,
    allowHandoff && !disabled,
  )
  const selected = applyTurnSettings(agent, value ?? undefined)
  const agents = resolveScopedAgents(defaults, repository, workspaceAgents)
  const selectedAgent =
    task.agentId && !value?.harness ? agents.find((item) => item.id === task.agentId) : undefined
  const change = async (next: TaskHarness) => {
    if (disabled || handoff.busy) return false
    const issue = permissionPolicyUIIssue(next, permissionPolicySupported)
    if (issue) {
      setError(issue)
      return false
    }
    setError('')
    if (
      next.provider !== agent.provider ||
      (next.provider === 'acp' &&
        (next.acpInstallationId ?? '') !== (agent.acpInstallationId ?? ''))
    )
      return handoff.available ? handoff.choose(next) : false
    onChange(agentTurnSettings(next, full))
    return true
  }
  return (
    <>
      <ComposerSettingsControls
        taskId={task.id}
        directAccess={directAccess}
        accessAgentId={task.agentId}
        renderControls={
          renderControls
            ? ({ model, access }) =>
                renderControls({
                  model: (
                    <>
                      {model}
                      {value && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => onChange(null)}
                        >
                          Use thread defaults
                        </Button>
                      )}
                    </>
                  ),
                  access,
                })
            : undefined
        }
        modelOnly={!full}
        value={selected}
        disabled={!!disabled || handoff.busy}
        agents={agents}
        selectedAgent={selectedAgent}
        repositoryId={task.repositoryId}
        lockedProvider={handoff.available ? undefined : agent.provider}
        lockedInstallationId={
          !handoff.available && agent.provider === 'acp'
            ? (agent.acpInstallationId ?? '')
            : undefined
        }
        onChange={change}
        onUseHarness={change}
        onSelectAgent={async (id) => {
          const preset = agents.find((item) => item.id === id)
          return preset ? change(preset) : false
        }}
        onConfigure={() => setConfigure(true)}
      />
      {!renderControls && value && (
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(null)}>
          Use thread defaults
        </Button>
      )}
      {(() => {
        const feedback = (
          <>
            {handoff.notice}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </>
        )
        return noticeContainer ? createPortal(feedback, noticeContainer) : feedback
      })()}
      {configure && full && (
        <HarnessDialog
          task={task}
          initialValue={selected}
          onSave={change}
          onClose={() => setConfigure(false)}
        />
      )}
    </>
  )
}
