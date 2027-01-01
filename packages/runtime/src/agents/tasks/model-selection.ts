import { nextQueuedMessage } from '@dovo/protocol'
import {
  acpHarnessName,
  acpInstallationHarness,
  acpModeControl,
  acpModelSetting,
  changeAgentProvider,
  changeModelSettings,
  decode,
  decodeResult,
  defaultTaskHarness,
  modelCatalogSchema,
  modelDiscoveryInput,
  modelPreferenceKey,
  modelReasoningLevels,
  mutableStruct,
  providerSchema,
  resolveTaskAgent,
  permissionPolicyWithinCeiling,
  supportsAccess,
  taskHarnessSchema,
  type AcpInstallation,
  type Agent,
  type ModelCatalog,
  type Task,
  type TaskHarness,
} from '@dovo/protocol'
import { Effect, Schema } from 'effect'
import { isDeepStrictEqual } from 'node:util'
import type Database from 'better-sqlite3'
import { RuntimeDefaults } from '../../storage/runtime-defaults.js'
import { RuntimePreferences } from '../../storage/runtime-preferences.js'
import type { WorkspaceStore } from '../../storage/workspace.js'
import type { AgentRegistry } from '../configuration/registry.js'
import { agentDiscoveryCache } from '../catalogs/discovery-cache.js'
import { configuredModelCatalogKey } from '../catalogs/model-cache.js'
import { HttpError, runtimeOperation, runtimeProgram } from '../../errors.js'
import { isUtilityToolUseError, type TitleGeneration } from './title-generation.js'
import { stripReasoningTags } from './text-generator.js'
import { matchesDirectMessage, type DirectMessage } from './task-queue.js'

const parsedModelSelectionSchema = mutableStruct({
  id: Schema.Union([Schema.String, Schema.Number]),
  reason: Schema.String,
  reasoning: Schema.optional(Schema.NullOr(Schema.String)),
  acpMode: Schema.optional(Schema.NullOr(Schema.String)),
})

/** Parse one model-selection JSON object, tolerating <think> blocks, markdown fences, or brief presentation around it. */
export function parseModelSelectionOutput(output: string) {
  const cleaned = stripReasoningTags(output)
  let raw: unknown
  try {
    raw = JSON.parse(
      cleaned
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim(),
    )
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start < 0 || end < start) return undefined
    try {
      raw = JSON.parse(cleaned.slice(start, end + 1))
    } catch {
      return undefined
    }
  }
  const decoded = decodeResult(parsedModelSelectionSchema, raw)
  if (!decoded.success) return { raw, parsed: undefined as undefined }
  return {
    raw,
    parsed: {
      id: String(decoded.data.id).trim(),
      reason: decoded.data.reason,
      reasoning: decoded.data.reasoning ?? undefined,
      acpMode: decoded.data.acpMode ?? undefined,
    },
  }
}

type Candidate = {
  discovery: Agent
  catalog?: ModelCatalog
  generation: string
  id: string
  name: string
  harness: TaskHarness
  description?: string
  specialty?: string
  acpInstallationId?: string
  acpName?: string
  acpModes?: readonly { id: string; name: string }[]
  acpCommands?: readonly { name: string; description: string }[]
  reasoning: readonly { id: string; name: string }[]
}

// Once Send saves a prompt, draft edits and title/view updates are independent of
// that selection. Compare its input and execution choices, rather than all UI state.
const selectionState = (task: Task, input?: string | DirectMessage) => {
  // Pausing changes delivery, not the prompt used for this model choice.
  const queued =
    typeof input === 'object' ? task.queue?.find((item) => item.id === input.id) : task.queue?.[0]
  if (typeof input === 'object' && !matchesDirectMessage(input, queued))
    throw new HttpError(409, 'The queued message changed during model selection.')
  const message = queued ?? task.messages.find((item) => item.role === 'user')
  return {
    repositoryId: task.repositoryId,
    autoProject: task.autoProject,
    linkedCheckouts: task.linkedCheckouts,
    pendingLinkedCheckouts: task.pendingLinkedCheckouts,
    execution: task.execution,
    existingWorktreePath: task.existingWorktreePath,
    agentId: task.agentId,
    harness: task.harness,
    agentOverrides: task.agentOverrides,
    modelSelection: task.modelSelection,
    modelSelectionDifficulty: task.modelSelectionDifficulty,
    sessionId: task.sessionId,
    delegation: task.delegation,
    turns: task.turns?.length,
    message: message && { ...message, paused: undefined },
    draft: typeof input === 'string' ? input : message ? undefined : task.draft,
  }
}

/** Resolves only pending first-turn modes. The durable concrete harness owns later turns. */
export class ModelSelection {
  private discovery: ReturnType<typeof agentDiscoveryCache>
  constructor(
    private db: Database.Database,
    private store: WorkspaceStore,
    private registry: AgentRegistry,
    private titles: TitleGeneration,
    private installations: () => readonly AcpInstallation[] = () => [],
  ) {
    this.discovery = agentDiscoveryCache(db, registry)
  }

  private requireEnabled() {
    if (!new RuntimePreferences(this.db).get().enableSmartModelSelection)
      throw new HttpError(
        403,
        'Tune and Maestro modes are disabled on this computer. Enable them in settings or choose a model manually.',
      )
  }

  /**
   * Read-only background pre-warm of provider availability and model catalogs while Scope runs.
   * Deduplicates automatically via HarnessAvailabilityCache and ModelCatalogCache.
   */
  prewarm(repositoryId: string, sameHarness: boolean) {
    if (!new RuntimePreferences(this.db).get().enableSmartModelSelection) return
    const defaults = this.store.taskDefaults(repositoryId).harness
    void this.candidates(repositoryId, defaults, sameHarness).catch(() => {})
  }

  resolveEffect(id: string, input?: string | DirectMessage, signal?: AbortSignal) {
    return runtimeProgram(
      Effect.gen({ self: this }, function* () {
        signal?.throwIfAborted()
        const before = this.store.task(id)
        if (!before.modelSelection) return
        const selected = selectionState(before, input)
        const text = typeof input === 'object' ? selected.message?.text : input
        if (before.modelSelection !== 'inherit') this.requireEnabled()
        if (before.turns?.length || before.sessionId || before.delegation)
          throw new HttpError(409, 'Choose Inherit, Tune or Maestro before the first turn.')
        if (before.autoProject)
          throw new HttpError(409, 'Resolve Scope mode before choosing a model.')
        const projectDefaults = this.store.taskDefaults(before.repositoryId).harness
        const current = resolveTaskAgent(before, this.store.get().agents) ?? projectDefaults
        const policy = changeAgentProvider(
          { ...current, id: 'policy', name: 'Thread permissions' },
          projectDefaults.provider,
        )
        if (
          !permissionPolicyWithinCeiling(current, policy) ||
          !supportsAccess(policy.provider, policy.permission)
        )
          throw new HttpError(
            409,
            'The selected provider cannot preserve this thread’s permissions. Choose a compatible provider manually.',
          )
        const defaults = {
          ...projectDefaults,
          permission: policy.permission,
          approvalPolicy: policy.approvalPolicy,
          sandboxMode: policy.sandboxMode,
        }
        let harness: TaskHarness = defaults
        if (before.modelSelection !== 'inherit') {
          const progress = (current: string) => {
            const task = this.store.taskSummary(id)
            if (task.status !== 'running' || task.runPhase !== 'preparing') return
            this.store.updateTask(id, (task) => ({
              ...task,
              preparation: {
                steps: ['models', before.modelSelection === 'auto' ? 'tune' : 'maestro', 'agent'],
                current,
                startedAt: new Date().toISOString(),
              },
            }))
          }
          progress('models')
          const candidates = yield* runtimeOperation(() =>
            this.candidates(before.repositoryId, defaults, before.modelSelection === 'auto'),
          )
          signal?.throwIfAborted()
          if (!candidates.length)
            throw new HttpError(
              409,
              'No available models were found. Configure a harness or choose a model manually.',
            )
          progress(before.modelSelection === 'auto' ? 'tune' : 'maestro')
          const defaultAcpName = acpHarnessName(defaults, this.installations())
          const output = yield* this.titles
            .selectModelEffect(
              JSON.stringify({
                request:
                  text ??
                  (
                    nextQueuedMessage(before) ??
                    before.messages.find((message) => message.role === 'user')
                  )?.text ??
                  before.draft,
                project: this.store
                  .get()
                  .repositories.find((repo) => repo.id === before.repositoryId)?.name,
                linkedProjects: before.linkedCheckouts?.map((link) => ({
                  name: this.store.get().repositories.find((repo) => repo.id === link.repositoryId)
                    ?.name,
                  access: link.access,
                })),
                difficulty: before.modelSelectionDifficulty ?? 'auto',
                default: {
                  provider: defaults.provider,
                  ...(defaults.acpInstallationId
                    ? { acpInstallationId: defaults.acpInstallationId }
                    : {}),
                  ...(defaultAcpName ? { acpName: defaultAcpName } : {}),
                  model: defaults.model,
                  ...(defaults.acpMode ? { acpMode: defaults.acpMode } : {}),
                },
                candidates: candidates.map(
                  ({
                    id,
                    name,
                    harness,
                    description,
                    specialty,
                    acpInstallationId,
                    acpName,
                    acpModes,
                    acpCommands,
                    reasoning,
                  }) => ({
                    id,
                    name,
                    provider: harness.provider,
                    ...(acpInstallationId ? { acpInstallationId } : {}),
                    ...(acpName ? { acpName } : {}),
                    model: harness.model,
                    description,
                    specialty,
                    ...(harness.acpMode ? { acpMode: harness.acpMode } : {}),
                    ...(acpModes?.length ? { acpModes } : {}),
                    ...(acpCommands?.length ? { acpCommands } : {}),
                    reasoning,
                    defaultReasoning: harness.reasoning,
                    preferred:
                      harness.provider === defaults.provider &&
                      harness.acpInstallationId === defaults.acpInstallationId &&
                      harness.model === defaults.model,
                  }),
                ),
              }),
              before.modelSelection,
              signal,
            )
            .pipe(
              Effect.catch((error) => {
                if (!signal?.aborted && isUtilityToolUseError(error)) {
                  return Effect.logWarning(
                    'Model selection attempted to use tools; falling back to default harness',
                    error,
                  ).pipe(Effect.as(undefined))
                }
                return Effect.fail(error)
              }),
            )
          if (output !== undefined) {
            const extracted = parseModelSelectionOutput(output)
            if (!extracted) {
              throw new HttpError(
                502,
                'Model selection returned invalid JSON. Choose a model manually or try again.',
              )
            }
            const parsed = extracted.parsed
            const chosen = parsed
              ? candidates.find((candidate) => candidate.id === parsed.id)
              : undefined
            if (!chosen || !parsed)
              throw new HttpError(
                502,
                'Model selection returned an unavailable model. Choose a model manually or try again.',
              )
            if (
              configuredModelCatalogKey(chosen.discovery, this.registry, this.installations()) !==
                chosen.generation ||
              new RuntimeDefaults(this.db).get().modelPreferences?.[
                modelPreferenceKey(
                  chosen.harness.provider,
                  chosen.harness.model,
                  chosen.harness.acpInstallationId,
                )
              ]?.disabled
            )
              throw new HttpError(409, 'Model availability changed during selection. Try again.')
            const rawReasoning = parsed.reasoning?.trim()
            const matchedReasoning = rawReasoning
              ? chosen.reasoning.find(
                  (level) =>
                    level.id === rawReasoning ||
                    level.id.toLowerCase() === rawReasoning.toLowerCase() ||
                    level.name.toLowerCase() === rawReasoning.toLowerCase(),
                )?.id
              : undefined
            const selectedReasoning =
              rawReasoning &&
              chosen.reasoning.length === 0 &&
              /^(none|null|default)$/i.test(rawReasoning)
                ? undefined
                : (matchedReasoning ?? (rawReasoning || undefined))
            if (
              selectedReasoning &&
              !chosen.reasoning.some((level) => level.id === selectedReasoning)
            )
              throw new HttpError(
                502,
                'Model selection returned an unsupported reasoning level. Try again or choose a model manually.',
              )
            if (!selectedReasoning && chosen.reasoning.length)
              throw new HttpError(
                502,
                'Model selection did not choose a reasoning level. Try again.',
              )
            const rawAcpMode = parsed.acpMode?.trim()
            const matchedAcpMode = rawAcpMode
              ? chosen.acpModes?.find(
                  (mode) =>
                    mode.id === rawAcpMode ||
                    mode.id.toLowerCase() === rawAcpMode.toLowerCase() ||
                    mode.name.toLowerCase() === rawAcpMode.toLowerCase(),
                )?.id
              : undefined
            const selectedAcpMode =
              rawAcpMode && !chosen.acpModes?.length && /^(none|null)$/i.test(rawAcpMode)
                ? undefined
                : (matchedAcpMode ?? (rawAcpMode || undefined))
            if (selectedAcpMode && !chosen.acpModes?.some((mode) => mode.id === selectedAcpMode))
              throw new HttpError(
                502,
                'Model selection returned an unsupported ACP mode. Try again or choose a model manually.',
              )
            harness =
              selectedReasoning !== undefined && chosen.catalog?.acp
                ? changeModelSettings(
                    chosen.harness,
                    { reasoning: selectedReasoning },
                    chosen.catalog,
                  )
                : { ...chosen.harness, reasoning: selectedReasoning ?? chosen.harness.reasoning }
            if (selectedAcpMode)
              harness = acpModeControl(harness, chosen.catalog).change(selectedAcpMode)
          }
        }
        signal?.throwIfAborted()
        if (before.modelSelection !== 'inherit') this.requireEnabled()
        const latest = this.store.task(id)
        if (
          !isDeepStrictEqual(selectionState(latest, input), selected) ||
          !isDeepStrictEqual(
            resolveTaskAgent(latest, this.store.get().agents) ?? projectDefaults,
            current,
          ) ||
          !isDeepStrictEqual(this.store.taskDefaults(before.repositoryId).harness, projectDefaults)
        )
          throw new HttpError(409, 'The thread changed during model selection. Try again.')
        this.store.commitInitialModelSelection(id, harness)
      }),
    )
  }

  private async candidates(repositoryId: string, defaults: TaskHarness, sameHarness: boolean) {
    const installations = this.installations()
    const preferred: Agent = {
      ...defaults,
      id: 'default',
      name: acpHarnessName(defaults, installations) ?? 'Project/system default',
    }
    const agents: Agent[] = sameHarness
      ? [preferred]
      : [
          preferred,
          ...providerSchema.literals
            .filter((provider) => provider !== 'acp' && provider !== defaults.provider)
            .map((provider) => ({ ...defaultTaskHarness(provider), id: provider, name: provider })),
          ...installations
            .filter(
              (installation) =>
                !installation.needsRepair &&
                !(defaults.provider === 'acp' && defaults.acpInstallationId === installation.id),
            )
            .map((installation) => ({
              ...acpInstallationHarness(installation),
              id: installation.id,
              name: installation.name,
            })),
          ...this.store.agentsFor(repositoryId),
        ]
    const modelPreferences = new RuntimeDefaults(this.db).get().modelPreferences ?? {}
    const candidates: Candidate[] = []
    const seen = new Set<string>()
    let failures = 0
    // Launch all provider discoveries concurrently so fast/cached harnesses proceed immediately
    // while HarnessAvailabilityCache enforces the shared probe concurrency bound.
    const results = await Promise.allSettled(
      agents.map(async (agent) => {
        const generation = configuredModelCatalogKey(agent, this.registry, installations)
        const available = await this.discovery.availability.check(
          agent,
          this.registry,
          false,
          installations,
        )
        if (available === false) return []
        if (generation !== configuredModelCatalogKey(agent, this.registry, installations))
          throw new HttpError(409, 'Model configuration changed during discovery. Try again.')
        const adapter = await this.registry.get(agent.provider)
        const models = adapter.models
        if (available === undefined && !models)
          throw new Error('Harness discovery was inconclusive')
        const catalog = models
          ? await this.discovery.catalogs.get(
              generation,
              async () =>
                decode(
                  modelCatalogSchema,
                  await models(modelDiscoveryInput(this.registry.configure(agent))),
                ),
              false,
              () => {
                if (
                  generation !==
                  configuredModelCatalogKey(agent, this.registry, this.installations())
                )
                  throw new HttpError(
                    409,
                    'Model configuration changed during discovery. Try again.',
                  )
              },
            )
          : { models: [{ id: '', name: 'Provider default' }], reasoning: [] }
        // Keep account/launch configuration from the candidate; access comes from the project's policy.
        const policy = changeAgentProvider(preferred, agent.provider)
        if (!permissionPolicyWithinCeiling(preferred, policy)) return []
        const base = decode(taskHarnessSchema, {
          ...agent,
          permission: policy.permission,
          approvalPolicy: policy.approvalPolicy,
          sandboxMode: policy.sandboxMode,
        })
        const acpName = acpHarnessName(agent, installations)
        const acpModes = catalog.acp?.modes
        const acpCommands = catalog.acp?.commands.map(({ name, description }) => ({
          name,
          description,
        }))
        const defaultReasoningOption = catalog.acp?.configOptions.find(
          (option) => acpModelSetting(option) === 'reasoning',
        )
        const catalogModels: ModelCatalog['models'] = catalog.models.length
          ? catalog.models
          : [
              {
                id: '',
                name: 'Default',
                isDefault: true,
                ...(defaultReasoningOption?.currentValue
                  ? { defaultReasoning: defaultReasoningOption.currentValue }
                  : {}),
              },
            ]
        return catalogModels
          .filter(
            (model) =>
              !model.hidden &&
              !modelPreferences[
                modelPreferenceKey(agent.provider, model.id, agent.acpInstallationId)
              ]?.disabled,
          )
          .map((model) => ({
            discovery: agent,
            catalog,
            generation,
            name: `${agent.name} · ${model.name}`,
            description: model.description,
            specialty: model.specialty,
            ...(agent.acpInstallationId ? { acpInstallationId: agent.acpInstallationId } : {}),
            ...(acpName ? { acpName } : {}),
            ...(acpModes?.length ? { acpModes } : {}),
            ...(acpCommands?.length ? { acpCommands } : {}),
            reasoning: catalog.acp
              ? modelReasoningLevels(catalog, model.id)
              : (model.reasoning ?? catalog.reasoning),
            harness: {
              ...(catalog.acp
                ? changeModelSettings(base, { model: model.id }, catalog)
                : { ...base, model: model.id }),
              reasoning: model.defaultReasoning,
              serviceTier: undefined,
              cyberAccessProgram: undefined,
            },
          }))
      }),
    )
    for (const result of results) {
      if (result.status === 'rejected') {
        failures++
        continue
      }
      for (const candidate of result.value) {
        const key = JSON.stringify(candidate.harness)
        if (seen.has(key)) continue
        seen.add(key)
        candidates.push({ ...candidate, id: String(candidates.length) })
      }
    }
    if (!candidates.length && failures)
      throw new HttpError(
        502,
        'Could not discover available models. Refresh model discovery or choose a model manually.',
      )
    return candidates
  }
}
