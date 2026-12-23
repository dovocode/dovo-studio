import { acpV2Models } from '../providers/acp/acp-v2-services.js'
import { acpModelOption, acpReasoningOption, legacyAcpModels } from '../providers/acp/acp-models.js'
import {
  acpV1ModeOption,
  acpV1OptionOffers,
  applyAcpV1Option,
  setAcpV1Mode,
  splitAcpModelAndReasoning,
} from '../providers/acp/acp-v1-config.js'
import { homedir } from 'node:os'
import { isAntigravityAcp, type AgentDiscovery, type ModelCatalog } from '@dovo/protocol'
import { methods, type SessionConfigOption } from '@agentclientprotocol/sdk/unstable'
import type { AcpLaunch } from '../execution/types.js'
import {
  acpControl,
  initializeAcp,
  legacyAcpLaunch,
  openAcpConnection,
} from '../providers/acp/acp-connection.js'

function options(config: SessionConfigOption[] | null | undefined, category: string) {
  const entry =
    category === 'model'
      ? acpModelOption(config)
      : category === 'thought_level'
        ? acpReasoningOption(config)
        : acpV1ModeOption(config)
  return entry?.type === 'select'
    ? entry.options
        .flatMap((item) => ('options' in item ? item.options : [item]))
        .map((item) => ({ id: item.value, name: item.name }))
    : []
}

export async function acpModels(agent: AgentDiscovery, launch?: AcpLaunch): Promise<ModelCatalog> {
  if (!launch?.command && !agent.endpoint)
    throw new Error('Set an ACP executable to discover its models')
  const command = launch ?? {
    ...legacyAcpLaunch(agent.endpoint, agent.args ?? []),
    env: agent.env ?? {},
  }
  const v2 = await acpV2Models(command, agent)
  if (v2.handled) return v2.value
  let commands: Array<{ name: string; description: string; inputHint?: string }> = []
  let updatedConfig: SessionConfigOption[] | undefined
  const connection = openAcpConnection(command, {
    requestPermission: () => ({ outcome: { outcome: 'cancelled' } }),
    sessionUpdate: ({ update }) => {
      if (update.sessionUpdate === 'available_commands_update')
        commands = update.availableCommands.map((item) => ({
          name: item.name,
          description: item.description,
          inputHint: item.input?.hint,
        }))
      if (update.sessionUpdate === 'config_option_update') updatedConfig = update.configOptions
    },
  })
  let closeSessionId: string | undefined
  let canClose = false
  let succeeded = false
  try {
    const initialization = await initializeAcp(connection, {
      session: { configOptions: { boolean: {} } },
    })
    canClose = !!initialization.agentCapabilities?.sessionCapabilities?.close
    const session = await acpControl(
      connection,
      connection.rpc.request(methods.agent.session.new, { cwd: homedir(), mcpServers: [] }),
      'model discovery',
    )
    closeSessionId = session.sessionId
    let config = updatedConfig ?? session.configOptions
    const modeOption = acpV1ModeOption(config)
    if (
      agent.acpMode &&
      (modeOption
        ? acpV1OptionOffers(modeOption, agent.acpMode)
        : session.modes?.availableModes.some(({ id }) => id === agent.acpMode))
    ) {
      config =
        (await setAcpV1Mode(
          connection,
          closeSessionId,
          { ...session, configOptions: config },
          agent.acpMode,
        )) ??
        updatedConfig ??
        config
    }
    const legacy = legacyAcpModels(session)
    let legacyModel = legacy?.currentModelId
    const modelOption = acpModelOption(config)
    const resolvedModel =
      agent.model && modelOption
        ? splitAcpModelAndReasoning(modelOption, agent.model, undefined).model
        : agent.model
    if (resolvedModel && modelOption && config && acpV1OptionOffers(modelOption, resolvedModel))
      config = await applyAcpV1Option(
        connection,
        session.sessionId,
        config,
        modelOption,
        resolvedModel,
        'model discovery',
      )
    if (
      agent.model &&
      !modelOption &&
      legacy?.availableModels.some(({ modelId }) => modelId === agent.model)
    ) {
      if (legacyModel !== agent.model) {
        updatedConfig = undefined
        await acpControl(
          connection,
          connection.rpc.request('session/set_model', {
            sessionId: session.sessionId,
            modelId: agent.model,
          }),
          'model selection',
        )
        legacyModel = agent.model
        config = updatedConfig ?? config
      }
    }
    for (const [configId, value] of Object.entries(agent.acpConfig ?? {})) {
      if (agent.model && acpModelOption(config)?.id === configId) continue
      const option = config?.find((item) => item.id === configId)
      if (!config || !option || !acpV1OptionOffers(option, value)) continue
      if (agent.acpMode && acpV1ModeOption(config)?.id === configId) continue
      config = await applyAcpV1Option(connection, session.sessionId, config, option, value)
    }
    const configured = options(config, 'model')
    const models = configured.length
      ? configured
      : (legacy?.availableModels ?? []).map((model) => ({
          id: model.modelId,
          name: model.name,
          description: model.description ?? undefined,
          isDefault: model.modelId === legacy?.currentModelId,
        }))
    const currentModel = acpModelOption(config)?.currentValue ?? legacyModel
    const currentReasoning = acpReasoningOption(config)?.currentValue
    const perModelReasoning = new Map<
      string,
      { reasoning: Array<{ id: string; name: string }>; defaultReasoning?: string }
    >()
    const initialReasoning = options(config, 'thought_level')
    if (currentModel) {
      perModelReasoning.set(currentModel, {
        reasoning: initialReasoning,
        ...(typeof currentReasoning === 'string' ? { defaultReasoning: currentReasoning } : {}),
      })
    }
    // Antigravity reports thought_level only for the currently selected model; probe other
    // models even when the default model advertises none, then restore the initial selection.
    const activeModelOption = acpModelOption(config)
    if (
      isAntigravityAcp(agent.acpInstallationId, command.command, command.args) &&
      activeModelOption &&
      config &&
      models.length > 1
    ) {
      const otherModels = models.filter((model) => model.id !== currentModel)
      if (otherModels.length > 0) {
        let probeConfig = config
        for (const other of otherModels) {
          const opt = acpModelOption(probeConfig)
          if (!opt || !acpV1OptionOffers(opt, other.id)) continue
          try {
            probeConfig = await applyAcpV1Option(
              connection,
              session.sessionId,
              probeConfig,
              opt,
              other.id,
              'model discovery',
            )
            const levels = options(probeConfig, 'thought_level')
            const levelDefault = acpReasoningOption(probeConfig)?.currentValue
            perModelReasoning.set(other.id, {
              reasoning: levels,
              ...(typeof levelDefault === 'string' ? { defaultReasoning: levelDefault } : {}),
            })
          } catch {
            // Leave this model without per-model reasoning if selection fails.
          }
        }
        const restoreOption = acpModelOption(probeConfig)
        if (currentModel && restoreOption && acpV1OptionOffers(restoreOption, currentModel)) {
          try {
            config = await applyAcpV1Option(
              connection,
              session.sessionId,
              probeConfig,
              restoreOption,
              currentModel,
              'model discovery',
            )
          } catch {
            // Keep the initial config snapshot if restoring the default model fails.
          }
        }
      }
    }
    const modes = options(config, 'mode')
    const catalog: ModelCatalog = {
      models: models.map((model) => {
        const discovered = perModelReasoning.get(model.id)
        return {
          ...model,
          isDefault: model.id === currentModel,
          ...(discovered?.defaultReasoning
            ? { defaultReasoning: discovered.defaultReasoning }
            : {}),
          ...(discovered && discovered.reasoning.length > 0
            ? { reasoning: discovered.reasoning }
            : {}),
        }
      }),
      reasoning: options(config, 'thought_level'),
      acp: {
        modes: modes.length
          ? modes
          : (session.modes?.availableModes.map(({ id, name }) => ({ id, name })) ?? []),
        configOptions: (config ?? []).map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category ?? undefined,
          currentValue: String(item.currentValue),
          options:
            item.type === 'boolean'
              ? [
                  { id: 'true', name: 'On' },
                  { id: 'false', name: 'Off' },
                ]
              : item.options
                  .flatMap((choice) => ('options' in choice ? choice.options : [choice]))
                  .map((choice) => ({ id: choice.value, name: choice.name })),
        })),
        commands,
      },
    }
    succeeded = true
    return catalog
  } finally {
    try {
      if (succeeded && canClose && closeSessionId && !connection.signal.aborted)
        await acpControl(
          connection,
          connection.rpc.request(methods.agent.session.close, { sessionId: closeSessionId }),
          'session close',
        )
    } finally {
      await connection.close()
    }
  }
}
