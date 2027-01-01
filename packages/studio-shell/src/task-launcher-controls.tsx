import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useState, type ReactNode } from 'react'
import { useSelectedWorkspace } from './workspace-selector'
import {
  ComposerSettingsControls,
  type ComposerControlSlots,
  ModelSettings,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
import {
  taskModelSelectionDifficultySchema,
  resolveScopedAgents,
  type Repository,
  decode,
  taskHarnessSchema,
  defaultTaskHarness,
  modelCatalogSchema,
  type LauncherAgent,
  type TaskHarness,
  type AgentDiscovery,
} from '@dovo/protocol'

export function TaskLauncherControls({
  selection,
  onChange,
  disabled,
  repository,
  renderControls,
}: {
  selection: LauncherAgent
  onChange: (selection: LauncherAgent) => void
  disabled: boolean
  repository: Repository
  renderControls?: (controls: ComposerControlSlots) => ReactNode
}) {
  const uiText = useInterfaceText()

  const { workspaceAgents, defaults, smartModelSelectionEnabled, request, connected } =
    useSelectedWorkspace((store) => ({
      workspaceAgents: store.workspace.agents,
      defaults: store.snapshot?.defaults,
      smartModelSelectionEnabled: store.snapshot?.smartModelSelectionEnabled === true,
      request: store.request,
      connected: store.connected,
    }))
  const agents = resolveScopedAgents(defaults, repository, workspaceAgents)
  const [configure, setConfigure] = useState(false)
  const selectedAgent = agents.find((agent) => agent.id === selection.agentId)
  const value =
    selection.harness ??
    (selectedAgent
      ? decode(taskHarnessSchema, selectedAgent)
      : defaultTaskHarness(selection.provider))
  const change = async (harness: TaskHarness, standalone = false) => {
    if (disabled) return false
    const same =
      harness.provider === selection.provider &&
      harness.acpInstallationId === selection.acpInstallationId
    const agentId = !standalone && same ? selection.agentId : undefined
    onChange({
      ...selection,
      modelSelection: undefined,
      key: agentId ? `agent:${agentId}` : `harness:${harness.provider}`,
      name: agentId ? selection.name : harness.provider,
      agentId,
      provider: harness.provider,
      model: harness.model,
      acpInstallationId: harness.acpInstallationId,
      harness,
    })
    return true
  }
  const loadModels = useCallback(
    (agent: AgentDiscovery) => request('/api/agents/models', agent, modelCatalogSchema),
    [request],
  )
  return (
    <>
      <ComposerSettingsControls
        renderControls={renderControls}
        automaticModesEnabled={smartModelSelectionEnabled}
        modelSelection={selection.modelSelection}
        modelSelectionDifficulty={selection.modelSelectionDifficulty}
        onSelectDifficulty={async (reasoning) => {
          onChange({
            ...selection,
            modelSelectionDifficulty: decode(taskModelSelectionDifficultySchema, reasoning),
          })
          return true
        }}
        onSelectMode={async (mode) => {
          onChange({ ...selection, modelSelection: mode, agentId: undefined })
          return true
        }}
        repositoryId={repository.id}
        value={value}
        disabled={disabled}
        agents={agents}
        selectedAgent={selectedAgent}
        onChange={change}
        onUseHarness={(harness) => change(harness, true)}
        onConfigure={() => setConfigure(true)}
        onSelectAgent={async (id) => {
          const agent = agents.find((entry) => entry.id === id)
          if (!agent || disabled) return false
          onChange({
            key: `agent:${id}`,
            name: agent.name,
            agentId: id,
            provider: agent.provider,
            model: agent.model,
            acpInstallationId: agent.acpInstallationId,
            harness: decode(taskHarnessSchema, agent),
          })
          return true
        }}
      />
      <Dialog open={configure} onOpenChange={setConfigure}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{uiText('Agent configuration')}</DialogTitle>
          <DialogDescription className="shrink-0">
            Configure the agent for this thread.
          </DialogDescription>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {configure && (
              <ModelSettings
                agent={{ ...value, id: selectedAgent?.id ?? 'launcher', name: selection.name }}
                onChange={(agent) => void change(decode(taskHarnessSchema, agent))}
                loadModels={loadModels}
                connected={connected && !disabled}
                preferences={defaults?.modelPreferences}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
