import { humanPreemption } from '../../agents/tasks/director-claims.js'
import {
  SCRATCH_PROJECT_ID,
  agentHookDryTestRequestSchema,
  normalizeSearchText,
  harnessPluginCommandSchema,
  managedSkillSchema,
  mcpOAuthCommandSchema,
  previewHookMatcher,
  providerSchema,
  agentSchema,
  executionSchema,
} from '@dovo/protocol'
import { DECISION_DECK_PAUSE_ERROR } from '../../decision-deck/decision-deck.js'
import { SharedSkillBundles } from '../../agents/configuration/shared-skill-bundles.js'
import { executeHook } from '../../agents/execution/agent-hooks.js'
import type { Agent } from '@dovo/protocol'
import { claudeAutoDisabledBy } from '../../agents/configuration/claude-settings.js'
import { agentSecretReferenceSchema } from '@dovo/protocol'
import { spreadsheetPreview } from '../../scm/repositories/spreadsheet-preview.js'
import { isSpreadsheet } from '@dovo/protocol'
import { botPaused } from '@dovo/protocol'
import {
  deleteThreadRecords,
  releaseThreadResources,
  removeDeletedThreadFiles,
  removeThreadSandboxes,
  retireDeletedThreadInputs,
  retryDeletedThreadFiles,
  threadFamily,
  type ThreadLifecycleAction,
} from '../../agents/tasks/thread-deletion.js'
import { validateShared } from '../../storage/shared-settings-validation.js'
import { readBoundedFile, readRtfFile } from '../../scm/repositories/bounded-file-read.js'
import {
  formatCitedMessagePrompt,
  taskMessageSchema,
  draftSyncRequestSchema,
  draftSyncState,
  taskHistoryCounts,
  agentTodosSchema,
  turnSettingsSchema,
  nextQueuedMessage,
  queueTemplateCommandSchema,
  queueTemplateListRequestSchema,
  queueTemplateSource,
} from '@dovo/protocol'
import { workerProgressRequestSchema } from '@dovo/protocol'
import { workerProgress } from '../../studio/worker-progress.js'
import { localCommitRoute } from './local-commit-routes.js'
import { codexSessionRoute } from './codex-session-routes.js'
import { acknowledgeSubagentFailure } from '../../studio/subagent-failures.js'
import type { Services } from '../../services.js'
import { listWorktreesEffect, removeWorktreeEffect } from '../../scm/git/worktrees.js'
import { runtimeOperation, errorMessage } from '../../errors.js'
import { approvalDecisionSchema, linkedCheckoutsSchema } from '@dovo/protocol'
import { settingsScopeSchema, settingsScopes, scopedAgentEntries } from '@dovo/protocol'
import { scopedSettingsRoute } from './scoped-settings-routes.js'
import { startThreadEffect, threadStartAcknowledgement } from './thread-start.js'
import { harnessInstructionRoute } from './harness-instruction-routes.js'
import { decodeResult } from '@dovo/protocol'
import { codexNetworkDiagnostics } from '../../agents/execution/codex-network-diagnostics.js'
import { checkAdapterUpdates } from '../../agents/execution/diagnostics.js'
import { modelPreferencesSchema, agentPresetSchema, mutableArray } from '@dovo/protocol'
import {
  canChangeTaskCheckout,
  containerSandboxEnabled,
  resolveTaskAgent,
  taskContainerSandbox,
  taskSchema,
} from '@dovo/protocol'
import { taskMachineDraftState, taskMachineDraftStateSchema } from '@dovo/protocol'
import { isDeepStrictEqual } from 'node:util'
import { runtimeDefaultsSchema } from '@dovo/protocol'
import { acpRoute } from './acp-routes.js'
import { handoffTask } from '../../scm/tasks/task-handoff.js'
import { continueHarnessSchema } from '@dovo/protocol'
import { pendingHarnessSchema } from '@dovo/protocol'
import { savePendingHarness } from '../../agents/tasks/pending-harness.js'
import { continueHarness } from '../../agents/tasks/thread-handoff.js'
import { forkFromMessage } from '../../agents/tasks/message-fork.js'
import { forkMessageSchema } from '@dovo/protocol'
import { uncommittedChanges } from '../../scm/work/change-summary.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { runtimeSetupSchema, titleGenerationSettingsSchema } from '@dovo/protocol'
import { mutableStruct, strictStruct } from '@dovo/protocol'
import { minValue, maxValue, decode } from '@dovo/protocol'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { createFilePreview } from '../../scm/git/file-preview.js'
import { readFile, stat } from 'node:fs/promises'
import { repositoryPath, safeFile } from '../../scm/repositories/paths.js'
import { openContainedPreview } from '../../scm/repositories/file-preview-open.js'
import { replaceFileContents, withFileWrite } from '../../scm/repositories/file-writes.js'
import { searchRegistry } from '../../agents/catalogs/registry.js'
import {
  clearExecutableFingerprintCache,
  configuredModelCatalogKey,
} from '../../agents/catalogs/model-cache.js'
import { agentDiscoveryCache } from '../../agents/catalogs/discovery-cache.js'
import { harnessAvailabilityCandidates, builtInAgentDefinition } from '@dovo/protocol'
import {
  modelMentionReference,
  matchingModelMentions,
  modelReasoningLevels,
  type ModelMention,
  type ModelMentionReasoningLevel,
} from '@dovo/protocol'
import {
  searchSkills,
  installCatalogSkill,
  previewSkillPackage,
  installSkillPackage,
} from '../../agents/catalogs/skills.js'
import { importSkill, testMcpServer } from '../../agents/configuration/resources.js'
import { attachmentIdsSchema } from '@dovo/protocol'
import { startForkSchema, createSideThreadSchema, bringBackSideThreadSchema } from '@dovo/protocol'
import {
  agentDiscoverySchema,
  modelDiscoveryInput,
  modelCatalogSchema,
  questionReplySchema,
  notificationAnswerSchema,
} from '@dovo/protocol'
import type { IncomingMessage } from 'node:http'
import { Schema, Effect } from 'effect'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { nativeThreadReadSchema } from '@dovo/protocol'
const idSchema = maxValue(minValue(Schema.String, 1), 200)
/** `owner` is false for requests made with agent access; only owners reset the spend limit. */
export function agentsRoute(request: IncomingMessage, path: string, owner = false) {
  if (path.startsWith('/api/tasks/codex-sessions/')) return codexSessionRoute(request, path)
  if (path.startsWith('/api/tasks/pi-sessions/')) return codexSessionRoute(request, path)
  if (path.startsWith('/api/tasks/commits/')) return localCommitRoute(request, path)
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (path.startsWith('/api/agents/instructions/'))
        return yield* harnessInstructionRoute(request, path)
      const publicDefaults = (value: unknown) =>
        decode(runtimeDefaultsSchema, s.store.publicValue(value))
      const method = request.method
      if (method === 'POST' && path === '/api/agents/model-mentions') {
        const { taskId, query, progressive } = decode(
          mutableStruct({
            taskId: idSchema,
            query: maxValue(Schema.String, 100),
            progressive: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.taskSummary(taskId)
        if (query.trim().length < 2) return { models: [], unavailable: [] }
        const { availability: checker, catalogs: cache } = agentDiscoveryCache(s.db, s.agents)
        const installations = s.acpInstallations.list()
        const candidates = harnessAvailabilityCandidates(
          s.store.agentsFor(task.repositoryId),
          installations,
        )
        const models: ModelMention[] = []
        const unavailable: string[] = []
        const harnessCatalogs = new Set<string>()
        // Reuse readiness/catalog caches and bound discoveries across all configured harnesses.
        let index = 0
        let pending = false
        let notifyMatch: (() => void) | undefined
        const firstMatch = progressive
          ? new Promise<void>((resolve) => {
              notifyMatch = resolve
            })
          : undefined
        const discovery = Promise.all(
          Array.from({ length: Math.min(4, candidates.length) }, async () => {
            while (!pending && index < candidates.length) {
              const { id, agent } = candidates[index++]!
              try {
                const key = configuredModelCatalogKey(agent, s.agents, installations)
                // Reserve default catalogs before awaiting discovery. The built-in agent
                // aliases must not add the same models a second time. Keep scoped overrides
                // with different launch/account settings and all explicit saved profiles.
                if (id.startsWith('harness:')) harnessCatalogs.add(key)
                else if (builtInAgentDefinition(agent.id) && harnessCatalogs.has(key)) continue
                if (!(await checker.check(agent, s.agents, false, installations)) || pending)
                  continue
                const validate = () => {
                  if (key !== configuredModelCatalogKey(agent, s.agents, s.acpInstallations.list()))
                    throw new HttpError(409, 'Model configuration changed')
                }
                const adapter = await s.agents.get(agent.provider)
                const loadModels = adapter.models?.bind(adapter)
                if (!loadModels) continue
                const catalog = await cache.get(
                  key,
                  () => loadModels(s.agents.configure(agent)),
                  false,
                  validate,
                )
                const modelIds = new Set<string>()
                const start = models.length
                for (const model of catalog.models) {
                  if (!model.id || model.id === 'default' || model.hidden || modelIds.has(model.id))
                    continue
                  modelIds.add(model.id)
                  const reasoningLevels: ModelMentionReasoningLevel[] = []
                  const seenReasoning = new Set<string>()
                  for (const level of modelReasoningLevels(catalog, model.id)) {
                    if (!level.id || seenReasoning.has(level.id)) continue
                    seenReasoning.add(level.id)
                    reasoningLevels.push({ id: level.id, name: level.name || level.id })
                  }
                  const defaultReasoning =
                    model.defaultReasoning &&
                    reasoningLevels.some((level) => level.id === model.defaultReasoning)
                      ? model.defaultReasoning
                      : undefined
                  models.push({
                    reference: modelMentionReference(id, model.id),
                    name: model.name,
                    provider: agent.name,
                    model: model.id,
                    ...(reasoningLevels.length ? { reasoningLevels } : {}),
                    ...(defaultReasoning ? { defaultReasoning } : {}),
                  })
                }
                if (notifyMatch && matchingModelMentions(models.slice(start), query).length) {
                  notifyMatch()
                  notifyMatch = undefined
                }
              } catch {
                unavailable.push(agent.name)
              }
            }
          }),
        )
        if (firstMatch) {
          // Give fast catalogs one frame to finish together. Start only after a
          // match so an empty response never costs a second round trip.
          const ready = firstMatch.then(
            () => new Promise<true>((resolve) => setTimeout(() => resolve(true), 16)),
          )
          pending = yield* serviceResult(Promise.race([discovery.then(() => false), ready]))
        } else yield* serviceResult(discovery)
        return {
          models: matchingModelMentions(models, query),
          unavailable: [...unavailable],
          ...(pending ? { pending: true } : {}),
        }
      }
      if (method === 'POST' && path === '/api/tasks/prompt-suggestion') {
        const { id, turnId } = decode(
          mutableStruct({ id: idSchema, turnId: idSchema }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(s.titles.suggestNextPrompt(id, turnId))
      }
      if (method === 'POST' && path === '/api/agents/secrets/check') {
        const { reference } = decode(
          mutableStruct({ reference: agentSecretReferenceSchema }),
          yield* serviceResult(body(request)),
        )
        yield* serviceResult(
          s.agents.secretReferences.check(reference, AbortSignal.timeout(45000)).catch(() => {
            throw new HttpError(
              400,
              'Could not read this secret reference. Check its value and the secret manager login on this computer.',
            )
          }),
        )
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/agents/secrets/refresh') {
        s.agents.secretReferences.refresh()
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/agents/availability') {
        const input = decode(
          mutableStruct({
            repositoryId: Schema.optional(idSchema),
            taskId: Schema.optional(idSchema),
            checkAccess: Schema.optional(Schema.Boolean),
            refresh: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        const { taskId, refresh } = input
        const task = taskId ? s.store.get().tasks.find((item) => item.id === taskId) : undefined
        const repositoryId = task?.repositoryId ?? input.repositoryId
        const agents = s.store.agentsFor(repositoryId)
        const activeAgent = task && resolveTaskAgent(task, agents)
        const activeChoice = task?.agentId ? `agent:${task.agentId}` : 'harness:claude'
        if (refresh && s.agents.refreshPath) yield* serviceResult(s.agents.refreshPath())
        const { availability: checker } = agentDiscoveryCache(s.db, s.agents)
        const checkout =
          task && !task.replica
            ? yield* serviceResult(s.checkouts.fileDirectory(task.id).catch(() => undefined))
            : s.store.get().repositories.find((item) => item.id === repositoryId)?.path
        const settingsDirectory = input.checkAccess ? checkout : undefined
        const sandboxSupport = (agent: Agent) => {
          try {
            const configured = s.agents.configure(agent)
            return s.sandboxes.support(
              configured,
              s.agents.launch(configured),
              checkout,
              !!task && !checkout,
            )
          } catch (error) {
            return { supported: false, note: errorMessage(error).slice(0, 1000) }
          }
        }
        return yield* serviceResult(
          Promise.all(
            harnessAvailabilityCandidates(agents, s.acpInstallations.list()).map(
              async ({ id, agent }) => {
                const autoDisabledBy = async () => {
                  if (agent.provider !== 'claude' || !settingsDirectory) return
                  const configured = s.agents.configure(
                    id === activeChoice && activeAgent?.provider === 'claude' ? activeAgent : agent,
                  )
                  return claudeAutoDisabledBy(settingsDirectory, configured.env, configured.args)
                }
                const [available, restriction] = await Promise.all([
                  checker.check(agent, s.agents, refresh),
                  autoDisabledBy().catch(() => undefined),
                ])
                if (available === undefined) return undefined
                return {
                  id,
                  available,
                  // Local facts only; a missing executable in the container shows at run time.
                  sandbox: sandboxSupport(agent),
                  ...(restriction ? { claudeAutoDisabledBy: restriction } : {}),
                }
              },
            ),
          ).then((entries) => entries.filter((entry) => entry !== undefined)),
        )
      }
      if (
        method === 'POST' &&
        [
          '/api/agents/settings/read',
          '/api/agents/settings/save',
          '/api/agents/settings/sync',
          '/api/agents/settings/organization',
        ].includes(path)
      )
        return yield* scopedSettingsRoute(request, path)
      if (method === 'POST' && path === '/api/agents/codex/network-diagnostics') {
        const { agentId } = decode(
          mutableStruct({ agentId: Schema.optional(idSchema) }),
          yield* serviceResult(body(request)),
        )
        const agent = agentId ? s.store.agentsFor().find((item) => item.id === agentId) : undefined
        if (agentId && (!agent || agent.provider !== 'codex'))
          throw new HttpError(400, 'Choose a configured Codex agent')
        const configured = agent
          ? yield* serviceResult(s.agents.secretReferences.resolve(s.agents.configure(agent)))
          : undefined
        return yield* serviceResult(codexNetworkDiagnostics(s.commands.get(), configured))
      }
      if (method === 'POST' && path === '/api/agents/updates') {
        const { checkUpdates } = decode(
          mutableStruct({ checkUpdates: Schema.Boolean }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(
          checkAdapterUpdates(s.commands.get(), {
            checkUpdates,
            agents: s.store.get().agents.map((agent) => s.agents.configure(agent)),
          }),
        )
      }
      if (method === 'POST' && path === '/api/agents/presets/apply') {
        const { presets, retired, modelPreferences, modelPreferencesUpdatedAt } = decode(
          mutableStruct({
            presets: mutableArray(agentPresetSchema),
            retired: Schema.optional(mutableArray(idSchema)),
            modelPreferences: Schema.optional(modelPreferencesSchema),
            modelPreferencesUpdatedAt: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request)),
        )
        validateShared({ agents: presets })
        s.store.update((workspace) => {
          const agents = workspace.agents.map((agent) =>
            retired?.includes(agent.id)
              ? { ...agent, globalPreset: undefined, serverOverride: undefined }
              : agent,
          )
          for (const preset of presets) {
            const index = agents.findIndex((agent) => agent.id === preset.id)
            const current = agents[index]
            const next = current?.serverOverride
              ? { ...current, globalPreset: preset }
              : { ...preset, globalPreset: preset, serverOverride: false }
            if (index === -1) agents.push(next)
            else agents[index] = next
          }
          return { ...workspace, agents }
        })
        if (
          modelPreferences &&
          modelPreferencesUpdatedAt !== undefined &&
          modelPreferencesUpdatedAt > (s.defaults.get().globalModelPreferencesUpdatedAt ?? 0)
        ) {
          const current = s.defaults.get()
          const overrides = current.modelPreferenceOverrides ?? current.modelPreferences ?? {}
          s.defaults.save(
            {
              ...current,
              globalModelPreferencesUpdatedAt: modelPreferencesUpdatedAt,
              globalModelPreferences: modelPreferences,
              modelPreferenceOverrides: overrides,
              modelPreferences: { ...modelPreferences, ...overrides },
            },
            false,
          )
          s.store.bumpRevision()
        }
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/agents/presets/reset') {
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        s.store.update((workspace) => ({
          ...workspace,
          agents: workspace.agents.map((agent) =>
            agent.id === id && agent.globalPreset
              ? { ...agent.globalPreset, globalPreset: agent.globalPreset, serverOverride: false }
              : agent,
          ),
        }))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/agents/remove') {
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        if (s.titles.read().agentId === id)
          throw new HttpError(
            409,
            'Choose another configuration for titles and dictation before deleting this one',
          )
        s.store.removeAgent(id)
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/agents/models/reset') {
        const current = s.defaults.get()
        const saved = s.defaults.save(
          {
            ...current,
            modelPreferenceOverrides: {},
            modelPreferences: current.globalModelPreferences ?? {},
          },
          false,
        )
        s.store.bumpRevision()
        return yield* serviceResult(publicDefaults(saved))
      }
      if (method === 'POST' && path === '/api/agents/models/preference') {
        const input = decode(
          mutableStruct({
            key: maxValue(minValue(Schema.String, 1), 1000),
            favorite: Schema.optional(Schema.Boolean),
            disabled: Schema.optional(Schema.Boolean),
            inherit: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        const current = s.defaults.get()
        const preferences = current.modelPreferences ?? {}
        const overrides = { ...(current.modelPreferenceOverrides ?? preferences) }
        if (input.inherit) delete overrides[input.key]
        else
          overrides[input.key] = {
            favorite: input.favorite ?? preferences[input.key]?.favorite ?? false,
            disabled: input.disabled ?? preferences[input.key]?.disabled ?? false,
          }
        const saved = s.defaults.save(
          {
            ...current,
            modelPreferenceOverrides: overrides,
            modelPreferences: { ...current.globalModelPreferences, ...overrides },
          },
          false,
        )
        s.store.bumpRevision()
        return yield* serviceResult(publicDefaults(saved))
      }
      if (path.startsWith('/api/agents/acp/')) return yield* acpRoute(request, path)
      if (method === 'POST' && path === '/api/agents/catalogs/mcp')
        return yield* serviceResult(searchRegistry(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/agents/catalogs/skills')
        return yield* serviceResult(searchSkills(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/agents/catalogs/skills/package/preview')
        return yield* serviceResult(previewSkillPackage(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/agents/catalogs/skills/package/import')
        return yield* serviceResult(
          installSkillPackage(
            yield* serviceResult(body(request)),
            s.db.name === ':memory:'
              ? join(tmpdir(), 'dovo-catalog-skills')
              : join(dirname(resolve(s.db.name)), 'skills'),
          ),
        )
      if (method === 'POST' && path === '/api/agents/catalogs/skills/import')
        return yield* serviceResult(
          installCatalogSkill(
            yield* serviceResult(body(request)),
            s.db.name === ':memory:'
              ? join(tmpdir(), 'dovo-catalog-skills')
              : join(dirname(resolve(s.db.name)), 'skills'),
          ),
        )
      if (method === 'POST' && path === '/api/agents/skills/import')
        return yield* serviceResult(importSkill(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/tasks/document-symbols') {
        const input = decode(
          mutableStruct({
            repositoryId: maxValue(minValue(Schema.String, 1), 200),
            query: Schema.optional(maxValue(Schema.String, 160)),
            paths: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 400)), 24)),
          }),
          yield* serviceResult(body(request, 32 * 1024)),
        )
        const repo = s.store.get().repositories.find((item) => item.id === input.repositoryId)
        if (!repo) throw new HttpError(404, 'Repository not found.')
        const query = normalizeSearchText((input.query ?? '').trim())
        const targetPaths = input.paths?.length ? input.paths : []
        const symbols: Array<{ name: string; kind: string; path: string; line: number }> = []
        const symbolPattern =
          /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(function|class|interface|type|const|enum|struct|func|def|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/
        for (const relPath of targetPaths.slice(0, 24)) {
          try {
            const full = yield* serviceResult(safeFile(repo.path, relPath))
            const content = yield* serviceResult(readFile(full, 'utf8'))
            const lines = content.split('\n')
            for (let i = 0; i < lines.length; i++) {
              const match = symbolPattern.exec(lines[i]!)
              if (!match) continue
              const kind = match[1]!
              const name = match[2]!
              if (
                query &&
                !normalizeSearchText(name).includes(query) &&
                !normalizeSearchText(relPath).includes(query)
              )
                continue
              symbols.push({ name, kind, path: relPath, line: i + 1 })
              if (symbols.length >= 60) break
            }
          } catch {
            // Skip unreadable or binary files.
          }
          if (symbols.length >= 60) break
        }
        return { symbols }
      }
      if (method === 'POST' && path === '/api/agents/skills/preflight') {
        const input = decode(
          mutableStruct({ skills: maxValue(mutableArray(managedSkillSchema), 64) }),
          yield* serviceResult(body(request, 256 * 1024)),
        )
        const skillRoot =
          s.db.name === ':memory:'
            ? join(tmpdir(), 'dovo-catalog-skills')
            : join(dirname(resolve(s.db.name)), 'skills')
        return yield* serviceResult(new SharedSkillBundles(skillRoot).preflight(input.skills))
      }
      if (method === 'POST' && path === '/api/agents/hooks/test') {
        const input = decode(
          agentHookDryTestRequestSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        if (!input.confirmed) {
          throw new HttpError(400, 'Confirm before running a hook dry test.')
        }
        const sampleTarget = input.sampleTarget?.trim() || 'command'
        const preview = previewHookMatcher(input.hook.matcher, [sampleTarget])
        if (!preview.valid) {
          throw new HttpError(400, preview.error ?? 'Invalid hook matcher.')
        }
        const matched = preview.matches.length > 0
        if (!matched) {
          return {
            ok: true,
            matched: false,
            output: `Matcher did not match sample target "${sampleTarget}"; command was not executed.`,
            sampleTarget,
          }
        }
        const repo = input.repositoryId
          ? s.store.get().repositories.find((item) => item.id === input.repositoryId)
          : undefined
        const cwd = repo?.path || process.cwd()
        const controller = new AbortController()
        const cappedHook = {
          ...input.hook,
          timeoutSeconds: Math.min(input.hook.timeoutSeconds, 10),
        }
        const result = yield* serviceResult(
          executeHook(cappedHook, cwd, controller.signal, {
            version: 1,
            event: input.hook.event,
            cwd,
            harness: 'codex',
            tool: { id: 'dry-test', kind: 'command', name: sampleTarget, status: 'completed' },
          }),
        )
        return {
          ok: result.ok,
          matched: true,
          output: result.output.trim() || (result.ok ? 'Exit 0 (no output).' : 'Non-zero exit.'),
          sampleTarget,
        }
      }
      if (method === 'POST' && path === '/api/agents/mcp/test')
        return yield* serviceResult(
          testMcpServer(
            s.store.restoreSecrets(yield* serviceResult(body(request))),
            s.mcpApps.oauth,
          ),
        )
      if (method === 'POST' && path === '/api/agents/mcp/oauth') {
        const command = decode(mcpOAuthCommandSchema, yield* serviceResult(body(request, 16_384)))
        const oauth = s.mcpApps.oauth
        if (command.action === 'status') return { statuses: oauth.status(command.servers) }
        if (command.action === 'connect') return yield* serviceResult(oauth.connect(command.server))
        if (command.action === 'thread-warnings')
          return { warnings: s.mcpApps.threadOAuthWarnings(command.taskId) }
        if (command.action === 'thread-connect')
          return yield* serviceResult(s.mcpApps.connectThreadOAuth(command.taskId, command.warning))
        if (command.action === 'flow') return oauth.flow(command.flowId)
        if (command.action === 'cancel') return oauth.cancel(command.flowId)
        if (command.action === 'complete')
          return yield* serviceResult(oauth.complete(command.flowId, command.callbackUrl))
        return yield* serviceResult(oauth.disconnect(command.server))
      }
      if (method === 'POST' && path === '/api/agents/plugins')
        return yield* serviceResult(
          s.harnessPlugins.command(
            decode(harnessPluginCommandSchema, yield* serviceResult(body(request, 16_384))),
          ),
        )
      if (method === 'POST' && path === '/api/agents/setup/read')
        return yield* serviceResult({
          defaults: publicDefaults(s.defaults.get()),
          titles: s.titles.read(),
        })
      if (method === 'POST' && path === '/api/agents/defaults/save') {
        const input = decode(
          mutableStruct({ before: runtimeDefaultsSchema, after: runtimeDefaultsSchema }),
          s.store.restoreSecrets(yield* serviceResult(body(request))),
        )
        const current = s.defaults.get()
        if (isDeepStrictEqual(current, { ...input.after, configured: true }))
          return yield* serviceResult(s.store.publicValue(current))
        if (!isDeepStrictEqual(current, input.before))
          throw new HttpError(
            409,
            'Runtime defaults changed on another device. Reload settings before saving.',
          )
        if (input.after.harness.acpInstallationId) s.agents.launch(input.after.harness)
        return yield* serviceResult(publicDefaults(s.defaults.save(input.after)))
      }
      if (method === 'POST' && path === '/api/agents/setup/save') {
        const raw = s.store.restoreSecrets(yield* serviceResult(body(request)))
        const checked = raw !== null && typeof raw === 'object' && 'before' in raw && 'after' in raw
        const input = decode(runtimeSetupSchema, checked ? raw.after : raw)
        if (checked) {
          const before = decode(runtimeSetupSchema, raw.before)
          const current = { defaults: s.defaults.get(), titles: s.titles.read() }
          const after = { ...input, defaults: { ...input.defaults, configured: true } }
          if (isDeepStrictEqual(current, after))
            return yield* serviceResult(s.store.publicValue(current))
          if (!isDeepStrictEqual(current, before))
            throw new HttpError(409, 'Agent setup changed on another device. Reload before saving.')
        }
        if (input.defaults.harness.acpInstallationId) s.agents.launch(input.defaults.harness)
        return yield* serviceResult(
          s.db.transaction(() => ({
            defaults: publicDefaults(s.defaults.save(input.defaults)),
            titles: s.titles.save(input.titles),
          }))(),
        )
      }
      if (
        method === 'POST' &&
        (path === '/api/agents/title-settings/read' ||
          path === '/api/agents/selection-settings/read')
      )
        return yield* serviceResult(
          s.titles.read(
            path.includes('selection-settings') ? 'auto-selection' : 'title-generation',
          ),
        )
      if (
        method === 'POST' &&
        (path === '/api/agents/title-settings/save' ||
          path === '/api/agents/selection-settings/save')
      ) {
        const document = path.includes('selection-settings') ? 'auto-selection' : 'title-generation'
        const raw = yield* serviceResult(body(request))
        const checked = raw !== null && typeof raw === 'object' && 'before' in raw && 'after' in raw
        if (checked) {
          const before = decode(titleGenerationSettingsSchema, raw.before)
          const after = decode(titleGenerationSettingsSchema, raw.after)
          const current = s.titles.read(document)
          if (isDeepStrictEqual(current, after))
            return yield* serviceResult(s.store.publicValue(current))
          if (!isDeepStrictEqual(current, before))
            throw new HttpError(
              409,
              'Title settings changed on another device. Reload before saving.',
            )
          return yield* serviceResult(s.titles.save(after, document))
        }
        return yield* serviceResult(s.titles.save(raw, document))
      }
      if (method === 'POST' && path === '/api/tasks/draft-sync') {
        if (!owner) throw new HttpError(403, 'Only paired human clients can sync draft text.')
        const { id, write } = decode(
          draftSyncRequestSchema,
          yield* serviceResult(body(request, 1024 * 1024)),
        )
        const task = s.store.taskSummary(id)
        if (task.archived || task.archivedAt || task.example || task.machineHandoff || task.replica)
          throw new HttpError(409, 'Open the active thread on its owning computer to sync drafts.')
        const current = draftSyncState(task)
        if (!write || write.version !== current.version || current.text === write.text)
          return yield* serviceResult(current)
        s.store.patch({
          collection: 'tasks',
          id,
          changes: { draft: { before: task.draft, after: write.text } },
        })
        return yield* serviceResult(draftSyncState(s.store.taskSummary(id)))
      }
      if (method === 'POST' && path === '/api/tasks/draft-receive') {
        const input = decode(
          mutableStruct({
            task: taskSchema,
            gitIdentity: Schema.String,
            projectKind: Schema.optional(Schema.Literals(['scratch', 'folder'])),
          }),
          s.store.restoreSecrets(yield* serviceResult(body(request))),
        )
        const repo =
          input.projectKind === 'scratch' && input.task.repositoryId === SCRATCH_PROJECT_ID
            ? yield* serviceResult(s.scratch.ensure())
            : s.store.get().repositories.find((repo) => repo.id === input.task.repositoryId)
        if (
          !repo ||
          (input.projectKind
            ? repo.kind !== input.projectKind
            : !input.gitIdentity ||
              (yield* serviceResult(s.git.repositoryIdentity(repo.path, true))) !==
                input.gitIdentity)
        )
          throw new HttpError(
            409,
            'The destination project changed. Refresh projects and try again.',
          )
        if (
          !canChangeTaskCheckout(input.task) ||
          input.task.draftAttachments?.length ||
          input.task.draftTurnSettings ||
          input.task.workItem ||
          input.task.sideThread ||
          input.task.archivedAt ||
          input.task.worktreeSetupComplete !== undefined ||
          input.task.worktreeBase !== undefined ||
          input.task.worktreeInitialSnapshot !== undefined
        )
          throw new HttpError(400, 'Only unsent drafts can change machines')
        s.tasks.requireCheckoutReferencesAvailable(input.task)
        const existing = s.store.get().tasks.find((task) => task.id === input.task.id)
        if (existing) {
          if (existing.sideThread)
            throw new HttpError(409, 'Side threads stay on their original runtime.')
          if (!canChangeTaskCheckout(existing))
            throw new HttpError(409, 'This task already started on the destination machine')
          if (!existing.archivedAt) {
            if (
              !isDeepStrictEqual(taskMachineDraftState(existing), taskMachineDraftState(input.task))
            )
              throw new HttpError(
                409,
                'The destination already has a different draft. It has been preserved.',
              )
            return yield* serviceResult(existing)
          }
          s.store.updateTaskHistory(existing.id, () => input.task)
        } else
          s.store.patch({ collection: 'tasks', id: input.task.id, create: input.task, changes: {} })
        return yield* serviceResult(s.store.task(input.task.id))
      }
      if (method === 'POST' && path === '/api/tasks/draft-moved') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            draft: Schema.String,
            expected: taskMachineDraftStateSchema,
            repositoryId: idSchema,
            gitIdentity: Schema.String,
            projectKind: Schema.optional(Schema.Literals(['scratch', 'folder'])),
          }),
          s.store.restoreSecrets(yield* serviceResult(body(request))),
        )
        const repo = s.store.get().repositories.find((repo) => repo.id === input.repositoryId)
        if (
          !repo ||
          (input.projectKind
            ? repo.kind !== input.projectKind
            : !input.gitIdentity ||
              (yield* serviceResult(s.git.repositoryIdentity(repo.path, true))) !==
                input.gitIdentity)
        )
          throw new HttpError(409, 'The source project changed. Both drafts have been preserved.')
        const currentRepo = s.store
          .get()
          .repositories.find((entry) => entry.id === input.repositoryId)
        if (currentRepo?.path !== repo.path || currentRepo.kind !== repo.kind)
          throw new HttpError(409, 'The source project changed. Both drafts have been preserved.')
        const task = s.store.taskSummary(input.id)
        if (
          task.draft !== input.draft ||
          task.repositoryId !== input.repositoryId ||
          !isDeepStrictEqual(taskMachineDraftState(task), input.expected) ||
          !!task.draftAttachments?.length ||
          !canChangeTaskCheckout(task)
        )
          throw new HttpError(
            409,
            'The source draft changed or started. It has been preserved; the destination is still an unsent draft.',
          )
        s.store.updateTask(task.id, (current) => ({
          ...current,
          archivedAt: current.archivedAt ?? new Date().toISOString(),
        }))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/tasks/spend-limit/continue') {
        if (!owner) throw new HttpError(403, 'Only paired human clients can continue held work')
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        s.store.taskSummary(id)
        s.tasks.resetSpendLimit(id)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/quota/schedule') {
        if (!owner) throw new HttpError(403, 'Only paired human clients can schedule quota retries')
        const { id, turnId } = decode(
          strictStruct({ id: idSchema, turnId: idSchema }),
          yield* serviceResult(body(request)),
        )
        s.tasks.scheduleQuotaResume(id, turnId)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/quota/cancel') {
        if (!owner) throw new HttpError(403, 'Only paired human clients can cancel quota retries')
        const { id, turnId } = decode(
          mutableStruct({ id: idSchema, turnId: Schema.optional(idSchema) }),
          yield* serviceResult(body(request)),
        )
        s.tasks.cancelQuotaContinuation(id, turnId)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/lifecycle') {
        const { id, action, removeWorktrees, keepDesktopData } = decode(
          strictStruct({
            id: idSchema,
            action: Schema.Literals(['archive', 'restore', 'delete']),
            removeWorktrees: Schema.optional(Schema.Boolean),
            keepDesktopData: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        return yield* taskLifecycle(
          s,
          id,
          action,
          removeWorktrees,
          undefined,
          undefined,
          keepDesktopData,
        )
      }
      if (method === 'POST' && path === '/api/tasks/viewed') {
        const { id, turnId, viewed, expectedRevision } = decode(
          strictStruct({
            id: idSchema,
            turnId: idSchema,
            viewed: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => true))),
            expectedRevision: Schema.Number.pipe(Schema.check(Schema.isFinite()))
              .pipe(
                Schema.check(Schema.isInt()),
                Schema.check(
                  Schema.isBetween({
                    minimum: Number.MIN_SAFE_INTEGER,
                    maximum: Number.MAX_SAFE_INTEGER,
                  }),
                ),
              )
              .pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
          }),
          yield* serviceResult(body(request)),
        )
        const result = yield* serviceResult(
          s.toolGateway.invoke<{ ok: true }>(
            'tasks.viewed',
            { id, turnId, expectedRevision, viewed },
            {
              origin: 'app',
              taskId: id,
              readOnly: false,
              recheck: () => undefined,
            },
          ),
        )
        return yield* serviceResult(result.status === 'succeeded' ? result.output : { ok: true })
      }
      if (method === 'POST' && path === '/api/tasks/checklist/clear') {
        const { id, expectedItems } = decode(
          strictStruct({ id: idSchema, expectedItems: agentTodosSchema }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.taskSummary(id)
        if (task.nativeTodos?.length) {
          if (!isDeepStrictEqual(task.nativeTodos, expectedItems))
            throw new HttpError(409, 'The checklist changed. Review it before clearing it.', {
              mutationRejected: true,
            })
          s.store.updateTask(id, (current) => ({ ...current, nativeTodos: undefined }))
        }
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/projects/select')
        return yield* s.titles.selectProjectsEffect(yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/tasks/workspace/route')
        return yield* s.titles.routeWorkspaceEffect(yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/tasks/title') {
        const input = yield* serviceResult(body(request))
        const taskInput = decodeResult(
          mutableStruct({ taskId: idSchema, expectedTitle: Schema.optional(Schema.String) }),
          input,
        )
        const message = taskInput.success
          ? s.store.task(taskInput.data.taskId).messages.find((message) => message.role === 'user')
          : undefined
        const value = taskInput.success
          ? {
              taskId: taskInput.data.taskId,
              expectedTitle: taskInput.data.expectedTitle,
              text: message?.text ?? '',
              attachments: message?.attachments,
            }
          : input
        return yield* s.titles.generateEffect(value)
      }
      if (method === 'POST' && path === '/api/tasks/side-chat/save')
        return yield* serviceResult(s.titles.saveSideChat(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/tasks/side-chat/ask')
        return yield* s.titles.askSideChatEffect(yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/tasks/aside')
        return yield* s.titles.askEffect(yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/tasks/dictation/cleanup')
        return yield* s.titles.cleanupEffect(yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/tasks/answer') {
        const input = decode(questionReplySchema, yield* serviceResult(body(request)))
        if (s.questions.alreadyAnswered(input.id)) return { ok: true, alreadyAnswered: true }
        yield* serviceResult(
          s.questions.respondWithAttachments(
            input.id,
            input.answers,
            input.attachmentIdsByQuestion,
            input.outcomes,
            input.secretReferencesByQuestion,
          ),
        )
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/notifications/answer') {
        const input = decode(notificationAnswerSchema, yield* serviceResult(body(request)))
        s.questions.respondNotification(input)
        return yield* serviceResult({ ok: true })
      }
      if (
        method === 'POST' &&
        (path === '/api/agents/models' || path === '/api/agents/models/cached')
      ) {
        const input = decode(
          mutableStruct({
            ...agentDiscoverySchema.fields,
            refresh: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request, 32768)),
        )
        if (path === '/api/agents/models' && input.refresh) {
          clearExecutableFingerprintCache()
          if (s.agents.refreshPath) yield* serviceResult(s.agents.refreshPath())
        }
        const agent = modelDiscoveryInput(s.agents.configure(input))
        const key = configuredModelCatalogKey(input, s.agents, s.acpInstallations.list())
        const { catalogs: cache } = agentDiscoveryCache(s.db, s.agents)
        if (path === '/api/agents/models/cached') return cache.peek(key)
        const adapter = yield* serviceResult(s.agents.get(agent.provider))
        const models = adapter.models
        if (!models) throw new HttpError(400, 'This integration does not advertise models')
        const validate = () => {
          if (key !== configuredModelCatalogKey(input, s.agents, s.acpInstallations.list()))
            throw new HttpError(409, 'Model discovery configuration changed. Refresh the catalog.')
        }
        return yield* serviceResult(
          cache.get(
            key,
            async () => {
              validate()
              return decode(modelCatalogSchema, await models(agent))
            },
            input.refresh,
            validate,
          ),
        )
      }
      if (method === 'POST' && path === '/api/approvals') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            allow: Schema.Boolean,
            remember: Schema.optional(Schema.Boolean),
            decision: Schema.optional(approvalDecisionSchema),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        if (input.decision) s.approvals.decide(input.id, input.decision)
        else s.approvals.respond(input.id, input.allow, input.remember)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/agents/probe') {
        const { id, repositoryId, settingsScope } = decode(
          mutableStruct({
            id: idSchema,
            repositoryId: Schema.optional(idSchema),
            settingsScope: Schema.optional(settingsScopeSchema),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        const candidates = settingsScope
          ? scopedAgentEntries(
              s.defaults.get(),
              s.store.get().repositories.find((repo) => repo.id === repositoryId),
              s.store.get().agents,
              settingsScopes[settingsScopes.indexOf(settingsScope) + 1],
            ).map((entry) => entry.agent)
          : s.store.agentsFor(repositoryId)
        const agent = candidates.find((a) => a.id === id)
        if (!agent) throw new HttpError(404, 'Agent not found')
        if (s.agents.refreshPath) yield* serviceResult(s.agents.refreshPath())
        return yield* serviceResult(s.agents.check(agent))
      }
      if (method === 'POST' && (path === '/api/tasks/message' || path === '/api/tasks/steer')) {
        const input = decode(taskMessageSchema, yield* serviceResult(body(request)))
        const draft = {
          draftIdentity: input.draftIdentity,
          draftSyncVersion: input.draftSyncVersion,
        }
        const effectiveText =
          input.citations?.length || input.replyTo
            ? formatCitedMessagePrompt(input.text, input.citations, input.replyTo)
            : input.text
        if (!s.sessionLifecycle.canSendStructuredMessage(input.id))
          throw new HttpError(
            409,
            'This thread is currently active in an interactive terminal. Return to chat before sending structured messages.',
          )
        if (input.resumeStoppedChild !== undefined && !owner)
          throw new HttpError(403, 'Resume a stopped child from a paired client.')
        if (
          (input.sendNow || input.resumeStoppedChild !== undefined) &&
          (input.queueOnly || input.preserveQueuePause || path === '/api/tasks/steer')
        )
          throw new HttpError(400, 'Send now cannot be combined with queueing or steering')
        // Avoid spending or selecting a project for an already stale draft.
        // Accepted retries still go through normal message fingerprint validation.
        if (input.draftSyncVersion && !s.store.taskSubmission(input.id, input.messageId)) {
          if (input.createTask)
            throw new HttpError(400, 'Only existing threads have a shared draft.')
          s.tasks.queue.requireDraftVersion(input.id, input.draftSyncVersion)
        }
        if (input.attachmentIds.length) {
          // Only a fresh attachment lookup fails before any send side effects. Keep
          // an already admitted message's outcome recoverable through its receipt.
          try {
            s.attachments.metadata(input.id, input.attachmentIds)
          } catch (cause) {
            if (!(cause instanceof HttpError) || (cause.status !== 400 && cause.status !== 404))
              throw cause
            const task = s.store.get().tasks.find(({ id }) => id === input.id)
            const admitted =
              s.store.taskSubmission(input.id, input.messageId) ||
              (task
                ? task.queue?.some(({ id }) => id === input.messageId) ||
                  s.store.taskMessage(input.id, input.messageId)
                : s.store.unreadableTaskIds().includes(input.id))
            if (admitted) throw cause
            throw new HttpError(cause.status, cause.message, { mutationRejected: true })
          }
        }
        if (path === '/api/tasks/steer') {
          if (input.createTask) throw new HttpError(400, 'A new thread cannot be steered')
          if (input.queueOnly) throw new HttpError(400, 'A staged message cannot steer the agent')
          if (input.plan)
            throw new HttpError(409, 'Queue this message to plan before the agent changes anything')
          if (input.turnSettings)
            throw new HttpError(
              409,
              'Queue this message to use a different model or reasoning level',
            )
          if (!input.runId)
            throw new HttpError(
              409,
              'Update Dovo or refresh this thread before steering its current run',
            )
          if (owner) {
            s.tasks.resetSpendLimit(input.id, input.messageId)
            s.decisionDeck.clearTaskPause(input.id)
          }
          const preempt = owner && !s.store.taskSubmission(input.id, input.messageId)
          const steered = yield* s.tasks
            .steerEffect(
              input.id,
              input.messageId,
              effectiveText,
              input.attachmentIds,
              input.runId,
              s.runtimeId,
              draft,
            )
            .pipe(
              Effect.tap(() => {
                if (!input.sourceAssistantMessageId) return Effect.void
                s.store.updateTaskHistory(input.id, (task) => ({
                  ...task,
                  messages: task.messages.map((m) =>
                    m.id === input.sourceAssistantMessageId
                      ? { ...m, forkedDelivery: 'steered' as const, forkedSteered: true }
                      : m,
                  ),
                }))
                return Effect.void
              }),
              Effect.map(() => ({ ok: true as const })),
            )
          for (const pending of s.secureInputs.list()) {
            if (pending.taskId === input.id) {
              try {
                s.secureInputs.cancel(pending.taskId, pending.id, 'user')
              } catch {
                // Ignore if resolved or cancelled concurrently.
              }
            }
          }
          if (preempt) humanPreemption(s, input.id, input.messageId, input.text)
          return steered
        }
        if (input.createTask)
          yield* startThreadEffect(s, {
            messageId: input.messageId,
            createTask: input.createTask,
            captain: input.captain,
          })
        const before = s.store.taskSummary(input.id)
        // A message from a paired human resets unattended spend before it is queued.
        if (owner) {
          s.tasks.resetSpendLimit(input.id, input.messageId)
          if (!input.queueOnly && !input.preserveQueuePause) s.decisionDeck.clearTaskPause(input.id)
        }
        const firstSubmission =
          !taskHistoryCounts(before).messages &&
          !before.queue?.length &&
          !taskHistoryCounts(before).turns
        // Bots are standalone; automatic project selection never moves one into a project.
        if (input.selectProject && !before.bot) {
          const prefs = s.preferences.get()
          const nextSelection =
            before.modelSelection ??
            (before.autoProject ? prefs.autoProjectModelSelection : undefined)
          if (
            prefs.enableSmartModelSelection &&
            (nextSelection === 'auto' || nextSelection === 'smart')
          )
            s.modelSelection.prewarm(before.repositoryId, nextSelection === 'auto')
          yield* s.titles.selectProjectsEffect({
            id: input.id,
            requestId: input.messageId,
            text: input.text || 'Work with the attached files',
          })
        }
        const result = yield* s.tasks.sendEffect(
          input.id,
          input.messageId,
          effectiveText,
          input.attachmentIds,
          input.review,
          true,
          input.turnSettings,
          undefined,
          input.plan,
          input.queueOnly,
          input.preserveQueuePause,
          input.sendNow,
          input.initialTitle,
          'accepted',
          s.runtimeId,
          draft,
          input.resumeStoppedChild,
          owner ? () => humanPreemption(s, input.id, input.messageId, input.text) : undefined,
        )
        if (firstSubmission && input.initialTitle) {
          const expectedTitle = input.initialTitle.after
          Effect.runFork(
            runtimeOperation(() => {
              const task = s.store.task(input.id)
              const first =
                task.messages.find((message) => message.role === 'user') ?? task.queue?.[0]
              if (task.title !== expectedTitle || first?.id !== input.messageId) return undefined
              return {
                taskId: input.id,
                expectedTitle,
                text: input.text,
                attachments: s.attachments.metadata(input.id, input.attachmentIds),
              }
            }).pipe(
              Effect.flatMap((title) => (title ? s.titles.generateEffect(title) : Effect.void)),
              Effect.catch((error) => Effect.logWarning('Could not generate thread title', error)),
            ),
          )
        }
        return threadStartAcknowledgement(s, result)
      }
      if (
        method === 'POST' &&
        (path === '/api/tasks/queue-templates/list' || path === '/api/tasks/queue-templates')
      ) {
        if (!owner) throw new HttpError(403, 'Manage queue templates from a paired client.')
        const raw = yield* serviceResult(body(request))
        const requireProject = (repositoryId: string) => {
          if (!s.store.get().repositories.some((repo) => repo.id === repositoryId))
            throw new HttpError(400, 'Open a project thread to use queue templates.')
        }
        if (path.endsWith('/list')) {
          const { repositoryId } = decode(queueTemplateListRequestSchema, raw)
          requireProject(repositoryId)
          return { templates: s.queueTemplates.list(repositoryId) }
        }
        const input = decode(queueTemplateCommandSchema, raw)
        const task = s.store.taskSummary(input.taskId)
        requireProject(task.repositoryId)
        if (input.action === 'stage') {
          s.tasks.queue.stageTemplate(
            input.taskId,
            input.requestId,
            input.id,
            () => s.queueTemplates.get(task.repositoryId, input.id).steps,
          )
        } else if (input.action === 'delete') {
          s.queueTemplates.delete(task.repositoryId, input.id)
        } else {
          s.queueTemplates.save(
            task.repositoryId,
            input.id,
            input.name,
            input.queueFingerprint,
            () => {
              const source = queueTemplateSource(task.queue ?? [])
              if (!source || source.fingerprint !== input.queueFingerprint)
                throw new HttpError(
                  409,
                  'The queue changed. Review its text before saving the template.',
                )
              return source.steps
            },
          )
        }
        return { ok: true as const }
      }
      if (method === 'POST' && path === '/api/tasks/queue') {
        const input = decode(
          strictStruct({
            id: idSchema,
            action: Schema.Literals([
              'edit',
              'duplicate',
              'remove',
              'restore',
              'send-now',
              'steer',
              'up',
              'down',
              'move',
              'pause',
              'resume',
              'pause-message',
              'resume-message',
            ]),
            messageId: Schema.optional(idSchema),
            duplicateMessageId: Schema.optional(idSchema),
            restoreRequestId: Schema.optional(idSchema),
            beforeMessageId: Schema.optional(Schema.NullOr(idSchema)),
            expectedMessageIds: Schema.optional(maxValue(mutableArray(idSchema), 50)),
            expectedVersion: Schema.optional(maxValue(minValue(Schema.String, 64), 64)),
            text: Schema.optional(maxValue(Schema.String, 120000)),
            expectedText: Schema.optional(maxValue(Schema.String, 120000)),
            plan: Schema.optional(Schema.Boolean),
            expectedPlan: Schema.optional(Schema.Boolean),
            turnSettings: Schema.optional(Schema.NullOr(turnSettingsSchema)),
            expectedTurnSettings: Schema.optional(Schema.NullOr(turnSettingsSchema)),
            expectedDraftTurnSettings: Schema.optional(Schema.NullOr(turnSettingsSchema)),
            expectedDraftPlan: Schema.optional(Schema.Boolean),
            attachmentIds: Schema.optional(attachmentIdsSchema),
            expectedAttachmentIds: Schema.optional(attachmentIdsSchema),
            runId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        const targetId = input.id
        let wasBlockedByMessage: boolean
        try {
          wasBlockedByMessage = !!s.store.taskSummary(targetId).queue?.[0]?.paused
        } catch (error) {
          if (
            error instanceof HttpError &&
            error.status === 404 &&
            ['duplicate', 'move'].includes(input.action)
          )
            throw new HttpError(error.status, error.message, { mutationRejected: true })
          throw error
        }
        const resolvedMessageId = input.messageId
        const resolvedBeforeMessageId = input.beforeMessageId
        const resolvedExpectedMessageIds = input.expectedMessageIds
        if (input.action === 'restore' && input.restoreRequestId) {
          if (
            !resolvedMessageId ||
            input.expectedText === undefined ||
            input.expectedTurnSettings === undefined ||
            input.expectedDraftTurnSettings === undefined ||
            input.expectedAttachmentIds === undefined
          )
            throw new HttpError(400, 'Provide the queued message contents before restoring')
          const applied = s.tasks.queue.restore(targetId, {
            requestId: input.restoreRequestId,
            messageId: resolvedMessageId,
            expectedText: input.expectedText,
            expectedTurnSettings: input.expectedTurnSettings,
            expectedDraftTurnSettings: input.expectedDraftTurnSettings,
            expectedAttachmentIds: input.expectedAttachmentIds,
            expectedPlan: input.expectedPlan,
            expectedDraftPlan: input.expectedDraftPlan,
          })
          // Replaying a receipt acknowledges the restore without starting a later queued turn.
          if (!applied) return yield* serviceResult({ ok: true })
        } else if (input.action === 'duplicate') {
          if (!resolvedMessageId || !input.duplicateMessageId)
            throw new HttpError(400, 'Choose a queued message and a new message id for its copy')
          s.tasks.queue.duplicate(targetId, resolvedMessageId, input.duplicateMessageId)
        } else if (input.action === 'edit') {
          if (!resolvedMessageId || input.text === undefined || input.expectedText === undefined)
            throw new HttpError(
              400,
              'Choose a queued message and provide its new and original text',
            )
          s.tasks.queue.edit(
            targetId,
            resolvedMessageId,
            input.text,
            input.expectedText,
            input.turnSettings,
            input.expectedTurnSettings,
            input.attachmentIds ? s.attachments.metadata(targetId, input.attachmentIds) : undefined,
            input.expectedAttachmentIds,
            input.plan,
            input.expectedPlan,
          )
        } else if (input.action === 'move') {
          if (!resolvedMessageId || resolvedBeforeMessageId === undefined)
            throw new HttpError(400, 'Choose a queued message and its destination')
          s.tasks.queue.move(
            targetId,
            resolvedMessageId,
            resolvedBeforeMessageId,
            resolvedExpectedMessageIds,
          )
        } else if (input.action === 'send-now') {
          if (!resolvedMessageId || !input.expectedVersion)
            throw new HttpError(400, 'Choose a queued message and its current version.')
          if (owner) s.decisionDeck.clearTaskPause(targetId)
          yield* s.tasks.sendQueuedNowEffect(
            targetId,
            resolvedMessageId,
            input.expectedVersion,
            input.runId,
          )
        } else if (input.action === 'steer') {
          if (!input.runId)
            throw new HttpError(
              409,
              'Update Dovo or refresh this thread before steering its current run',
            )
          if (!resolvedMessageId) throw new HttpError(400, 'Choose a queued message to steer')
          if (owner) s.decisionDeck.clearTaskPause(targetId)
          yield* s.tasks.steerQueuedEffect(targetId, resolvedMessageId, input.runId)
        } else if (input.action === 'pause-message') {
          if (!resolvedMessageId) throw new HttpError(400, 'Choose a queued message to pause')
          s.tasks.queue.setPaused(targetId, resolvedMessageId, true)
        } else if (input.action === 'resume' || input.action === 'resume-message') {
          if (input.action === 'resume-message') {
            if (!resolvedMessageId) throw new HttpError(400, 'Choose a queued message to resume')
            s.tasks.queue.setPaused(targetId, resolvedMessageId, false)
            const afterUnpause = s.store.taskSummary(targetId)
            const head = nextQueuedMessage(afterUnpause)
            // Only unpause the whole queue / auto-start if the resumed message is the head item.
            if (!head || head.id !== resolvedMessageId) {
              return yield* serviceResult({ ok: true })
            }
          }
          if (owner) s.decisionDeck.clearTaskPause(targetId)
          if (!nextQueuedMessage(s.store.taskSummary(targetId))) {
            s.store.updateTask(targetId, (task) => ({
              ...task,
              queuePaused: false,
              ...(typeof task.error === 'string' && task.error.includes(DECISION_DECK_PAUSE_ERROR)
                ? { error: undefined }
                : {}),
            }))
            return yield* serviceResult({ ok: true })
          }
          if (s.store.taskSummary(targetId).status === 'running')
            s.store.updateTask(targetId, (t) => ({
              ...t,
              queuePaused: false,
              ...(typeof t.error === 'string' && t.error.includes(DECISION_DECK_PAUSE_ERROR)
                ? { error: undefined }
                : {}),
            }))
          else yield* s.tasks.startEffect(targetId)
        } else
          s.tasks.queue.change(
            targetId,
            input.action,
            resolvedMessageId,
            resolvedExpectedMessageIds,
            input.action === 'restore'
              ? { plan: input.expectedPlan, draftPlan: input.expectedDraftPlan }
              : undefined,
          )
        if (
          wasBlockedByMessage &&
          ['move', 'up', 'down', 'remove', 'restore'].includes(input.action)
        ) {
          const canContinue = () => {
            const task = s.store.get().tasks.find((task) => task.id === targetId)
            if (!task) return false
            return (
              !task.queuePaused &&
              !botPaused(task) &&
              !task.archived &&
              !task.archivedAt &&
              !task.restartRecovery &&
              task.status !== 'running' &&
              !s.tasks.hasWorkingFamily(targetId) &&
              !!nextQueuedMessage(task)
            )
          }
          if (canContinue())
            yield* s.tasks.startEffect(targetId, false, canContinue).pipe(
              Effect.catch((error) =>
                runtimeOperation(() => {
                  // The queue edit is already committed. A failed automatic start must not
                  // turn its acknowledgement into an uncertain mutation or undo its order.
                  if (
                    s.tasks.hasWorkingFamily(targetId) ||
                    !s.store.get().tasks.some((task) => task.id === targetId)
                  )
                    return
                  s.store.updateTask(targetId, (task) => ({
                    ...task,
                    queuePaused: true,
                    error: `Queue updated. Could not start: ${errorMessage(error)}`,
                  }))
                }),
              ),
            )
        }
        return yield* serviceResult({
          ok: true,
          ...(input.action === 'duplicate' ? { duplicateMessageId: input.duplicateMessageId } : {}),
          queueMessageIds:
            s.store
              .get()
              .tasks.find((task) => task.id === targetId)
              ?.queue?.map((message) => message.id) ?? [],
        })
      }
      if (method === 'POST' && path === '/api/tasks/feedback')
        return yield* serviceResult(s.tasks.feedback(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/tasks/schedule') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            text: Schema.optional(
              maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 20000),
            ),
            at: Schema.optional(Schema.String),
            removeId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.taskSummary(input.id)
        if (task.archived || task.archivedAt)
          throw new HttpError(409, 'Restore this task before scheduling a follow-up')
        if (input.removeId) {
          s.store.updateTask(input.id, (current) => ({
            ...current,
            scheduledMessages: current.scheduledMessages?.filter(
              (item) => item.id !== input.removeId,
            ),
          }))
          return { ok: true }
        }
        const when = input.at ? Date.parse(input.at) : NaN
        if (!input.text || !Number.isFinite(when) || when <= Date.now())
          throw new HttpError(400, 'Enter a message and a future time')
        if ((task.scheduledMessages?.length ?? 0) >= 50)
          throw new HttpError(409, 'Too many scheduled follow-ups')
        const scheduled = {
          id: crypto.randomUUID(),
          text: input.text,
          at: new Date(when).toISOString(),
        }
        s.store.updateTask(input.id, (current) => ({
          ...current,
          scheduledMessages: [...(current.scheduledMessages ?? []), scheduled],
        }))
        return { ok: true, id: scheduled.id }
      }
      if (method === 'POST' && path === '/api/tasks/start-after') {
        const input = decode(
          mutableStruct({ id: idSchema, sourceId: Schema.NullOr(idSchema) }),
          yield* serviceResult(body(request)),
        )
        const target = s.store.task(input.id)
        if (!input.sourceId) {
          s.store.updateTask(input.id, (current) => ({ ...current, startAfter: undefined }))
          return { ok: true }
        }
        if (
          target.status !== 'draft' ||
          target.turns?.length ||
          target.archived ||
          target.archivedAt ||
          target.bot ||
          target.example ||
          target.machineHandoff
        )
          throw new HttpError(409, 'Only an unsent draft can be chained')
        if (input.sourceId === input.id)
          throw new HttpError(400, 'A task cannot start after itself')
        const source = s.store.taskSummary(input.sourceId)
        const tasks = s.store.get().tasks
        let cursor: typeof source | undefined = source
        const seen = new Set([input.id])
        while (cursor) {
          if (seen.has(cursor.id)) throw new HttpError(400, 'Task chain would form a cycle')
          seen.add(cursor.id)
          const ancestorId: string | undefined = cursor.startAfter?.taskId
          if (!ancestorId) break
          cursor = tasks.find((task) => task.id === ancestorId)
        }
        const requested = target.messages.some(
          (message) => message.role === 'user' && message.text.trim(),
        )
        if (!requested && !target.draft.trim())
          throw new HttpError(400, 'Write the next task’s request before chaining it')
        s.store.updateTask(input.id, (current) => ({
          ...current,
          startAfter: {
            taskId: source.id,
            messageId: crypto.randomUUID(),
            text: requested ? '' : current.draft.trim(),
          },
        }))
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/message/bookmark') {
        const input = decode(
          mutableStruct({ id: idSchema, messageId: idSchema, bookmarked: Schema.Boolean }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.task(input.id)
        if (
          !task.messages.some(
            (message) => message.id === input.messageId && message.role === 'assistant',
          )
        )
          throw new HttpError(404, 'Reply not found')
        s.store.updateTaskHistory(input.id, (current) => ({
          ...current,
          messages: current.messages.map((message) =>
            message.id === input.messageId ? { ...message, bookmarked: input.bookmarked } : message,
          ),
        }))
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/commit-message') {
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        const cwd = yield* serviceResult(s.checkouts.directory(id))
        if (
          s.store
            .get()
            .repositories.find((repo) => repo.id === s.store.taskSummary(id).repositoryId)?.kind
        )
          throw new HttpError(400, 'This project does not use Git')
        const diff = yield* serviceResult(uncommittedChanges(s.git, cwd))
        if (!diff.trim()) throw new HttpError(409, 'There are no uncommitted changes to describe.')
        return yield* s.titles.commitMessageEffect({ id, diff })
      }
      if (method === 'POST' && path === '/api/tasks/commit') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            message: Schema.optional(
              maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 4000),
            ),
            push: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
            stagedOnly: Schema.Boolean.pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => false)),
            ),
            amend: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
          }),
          yield* serviceResult(body(request)),
        )
        if (
          s.store
            .get()
            .repositories.find((repo) => repo.id === s.store.taskSummary(input.id).repositoryId)
            ?.kind
        )
          throw new HttpError(400, 'This project does not use Git')
        if (s.store.taskSummary(input.id).status === 'running')
          throw new HttpError(409, 'Wait for the agent to finish before committing.')
        const cwd = yield* serviceResult(s.checkouts.directory(input.id))
        let message = input.message
        if (!message) {
          const diff = input.stagedOnly
            ? yield* serviceResult(s.git.readCommand(cwd, ['diff', '--cached']))
            : yield* serviceResult(uncommittedChanges(s.git, cwd))
          if (!diff.trim())
            throw new HttpError(
              409,
              input.stagedOnly
                ? 'There are no staged hunks to commit.'
                : 'There are no uncommitted changes to commit.',
            )
          message = (yield* s.titles.commitMessageEffect({ id: input.id, diff })).message
        }
        const commitMessage = message
        const commit = yield* serviceResult(
          s.tasks.withCheckoutMutation(cwd, async () => {
            if (s.store.taskSummary(input.id).status === 'running')
              throw new HttpError(409, 'Wait for the agent to finish before committing.')
            if (input.stagedOnly) {
              const counts = await s.git.stagedStatusCounts(cwd)
              if (counts.stagedFiles === 0)
                throw new HttpError(409, 'Stage at least one file or hunk before committing.')
            } else {
              await s.git.command(cwd, ['add', '-A', '--', '.'])
            }
            return s.git.commit(cwd, commitMessage, { amend: input.amend })
          }),
        )
        yield* serviceResult(
          refreshTaskChanges(s.store, s.git, input.id, cwd).catch(() => undefined),
        )
        s.activity.add('task', input.id, `Committed ${commit.slice(0, 8)}`, { commit })
        let pushError: string | undefined
        if (input.push)
          yield* serviceResult(
            s.git.push(cwd).catch((error: unknown) => {
              pushError = error instanceof Error ? error.message : String(error)
            }),
          )
        return { commit, ...(pushError ? { pushError } : {}) }
      }
      if (method === 'POST' && path === '/api/tasks/retry') {
        const input = decode(
          strictStruct({
            id: idSchema,
            turnId: idSchema,
            model: Schema.optional(maxValue(Schema.String, 200)),
          }),
          yield* serviceResult(body(request)),
        )
        if (owner) s.decisionDeck.clearTaskPause(input.id)
        return yield* s.tasks.retryTurnEffect(input.id, input.turnId, input.model)
      }
      if (method === 'POST' && path === '/api/tasks/fork') {
        const input = decode(
          mutableStruct({ id: idSchema, turnId: idSchema }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(s.tasks.fork(input.id, input.turnId))
      }
      if (method === 'POST' && path === '/api/tasks/fork-message') {
        const input = decode(forkMessageSchema, yield* serviceResult(body(request)))
        return yield* serviceResult(forkFromMessage(s, input))
      }
      if (method === 'POST' && path === '/api/tasks/worktree-thread') {
        const input = decode(
          mutableStruct({ id: idSchema, mode: Schema.Literals(['reuse', 'fork']) }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(s.tasks.newWorktreeThread(input.id, input.mode))
      }
      if (method === 'POST' && path === '/api/tasks/start-fork') {
        const input = decode(startForkSchema, yield* serviceResult(body(request)))
        return yield* serviceResult(
          s.tasks.startFork(input.id, input.forkId, input.text, input.attachmentIds),
        )
      }
      if (method === 'POST' && path === '/api/tasks/subagent-spawn') {
        const input = decode(
          strictStruct({
            taskId: idSchema,
            name: maxValue(minValue(Schema.String, 1), 100),
            prompt: maxValue(minValue(Schema.String, 1), 20000),
            agentId: Schema.optional(idSchema),
            provider: Schema.optional(providerSchema),
            model: Schema.optional(maxValue(Schema.String, 500)),
            reasoning: Schema.optional(maxValue(Schema.String, 100)),
            permission: Schema.optional(agentSchema.fields.permission),
            execution: Schema.optional(executionSchema),
          }),
          yield* serviceResult(body(request)),
        )
        return s.tasks.spawnManualSubagent(input)
      }
      if (method === 'POST' && path === '/api/tasks/worker-progress')
        return yield* serviceResult(
          workerProgress(
            s,
            decode(workerProgressRequestSchema, yield* serviceResult(body(request, 4096))),
          ),
        )
      if (method === 'POST' && path === '/api/tasks/side-thread/create') {
        const input = decode(createSideThreadSchema, yield* serviceResult(body(request)))
        return yield* serviceResult(
          s.tasks.createSideThread(input.id, input.childId, input.objective),
        )
      }
      if (method === 'POST' && path === '/api/tasks/side-thread/bring-back') {
        const input = decode(bringBackSideThreadSchema, yield* serviceResult(body(request)))
        return yield* serviceResult(s.tasks.bringBackSideThread(input.id, input.expectedDraft))
      }
      if (method === 'POST' && path === '/api/tasks/side-thread/discard') {
        const { id } = decode(strictStruct({ id: idSchema }), yield* serviceResult(body(request)))
        if (!s.store.get().tasks.some((task) => task.id === id) && s.store.wasTaskDeleted(id))
          return { ok: true }
        const reservation = s.tasks.reserveDeletion([id])
        return yield* Effect.gen(function* () {
          s.tasks.requireUnusedSideThread(id)
          return yield* taskLifecycle(s, id, 'delete', true, reservation, () =>
            s.tasks.requireUnusedSideThread(id),
          )
        }).pipe(Effect.ensuring(Effect.sync(() => s.tasks.releaseDeletion([id], reservation))))
      }
      if (method === 'POST' && path === '/api/tasks/side-thread/changes') {
        const { id } = decode(strictStruct({ id: idSchema }), yield* serviceResult(body(request)))
        return yield* serviceResult(s.tasks.sideThreadChanges(id))
      }
      if (method === 'POST' && path === '/api/tasks/side-thread/file-preview') {
        const input = decode(
          strictStruct({
            id: idSchema,
            before: Schema.String,
            after: Schema.String,
            path: maxValue(minValue(Schema.String, 1), 4000),
            full: Schema.optional(Schema.Boolean),
            patch: Schema.optional(Schema.Boolean),
            patchOnly: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(
          s.tasks.sideThreadFile(
            input.id,
            input.before,
            input.after,
            input.path,
            input.full,
            input.patch,
            input.patchOnly,
          ),
        )
      }
      if (method === 'POST' && path === '/api/tasks/handoff') {
        const input = decode(
          mutableStruct({ id: idSchema, target: Schema.Literals(['worktree', 'main']) }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(handoffTask(s, input.id, input.target))
      }
      if (method === 'POST' && path === '/api/tasks/continue-harness') {
        return yield* serviceResult(
          continueHarness(s, decode(continueHarnessSchema, yield* serviceResult(body(request)))),
        )
      }
      if (method === 'POST' && path === '/api/tasks/pending-harness')
        return savePendingHarness(
          s,
          decode(pendingHarnessSchema, yield* serviceResult(body(request))),
        )
      if (method === 'POST' && path === '/api/tasks/checkouts/save') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            before: linkedCheckoutsSchema,
            links: linkedCheckoutsSchema,
          }),
          yield* serviceResult(body(request)),
        )
        s.tasks.requireIdle(input.id)
        return yield* runtimeOperation(() =>
          s.checkouts.linked.save(input.id, input.before, input.links),
        )
      }
      if (method === 'POST' && path === '/api/tasks/checkouts/changes') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            checkoutId: idSchema,
            turnId: Schema.optional(idSchema),
            metadataOnly: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        if (input.turnId) {
          const checkpoint = s.store
            .taskTurn(input.id, input.turnId)
            ?.checkpoint?.linked?.find((item) => item.checkoutId === input.checkoutId)
          if (!checkpoint) throw new HttpError(404, 'Linked checkpoint not found')
          return { files: checkpoint.files }
        }
        const cwd = yield* serviceResult(s.checkouts.selectedDirectory(input.id, input.checkoutId))
        return { files: yield* serviceResult(s.git.changes(cwd, !input.metadataOnly)) }
      }
      if (method === 'POST' && path === '/api/tasks/file/preview') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            path: maxValue(minValue(Schema.String, 1), 4000),
            turnId: Schema.optional(idSchema),
            checkoutId: Schema.optional(idSchema),
            working: Schema.optional(Schema.Boolean),
            full: Schema.optional(Schema.Boolean),
            patch: Schema.optional(Schema.Boolean),
            patchOnly: Schema.optional(Schema.Boolean),
            branchComparison: Schema.optional(maxValue(Schema.String, 64)),
            checkpointFingerprint: Schema.optional(
              Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
            ),
          }),
          yield* serviceResult(body(request)),
        )
        if (input.branchComparison) {
          const cwd = yield* serviceResult(s.checkouts.directory(input.id))
          return yield* serviceResult(
            s.git.branchComparisonPreview(
              cwd,
              input.id,
              input.branchComparison,
              input.path,
              !!input.full,
              !!input.patch,
              !!input.patchOnly,
            ),
          )
        }
        return yield* serviceResult(
          s.tasks.filePreview(
            input.id,
            input.path,
            input.turnId,
            input.checkoutId,
            input.working,
            input.full,
            input.patch,
            input.checkpointFingerprint,
            input.patchOnly,
          ),
        )
      }
      if (method === 'POST' && path === '/api/tasks/file/restore') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            path: maxValue(minValue(Schema.String, 1), 4000),
            turnId: Schema.optional(idSchema),
            checkoutId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(
          s.tasks.restoreFile(input.id, input.path, input.turnId, input.checkoutId),
        )
      }
      if (method === 'POST' && path === '/api/tasks/turn/restore') {
        throw new HttpError(
          410,
          'Whole-turn restore has been removed. Review the checkpoint to restore a selected file.',
        )
      }
      if (method === 'POST' && path === '/api/tasks/turn/review-backup') {
        const input = decode(
          strictStruct({ id: idSchema, turnId: idSchema }),
          yield* serviceResult(body(request)),
        )
        return s.tasks.reviewUndoBackup(input.id, input.turnId)
      }
      if (method === 'POST' && path === '/api/tasks/files') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            query: maxValue(Schema.String, 200),
          }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.taskSummary(input.id)
        const repo = s.store.get().repositories.find((item) => item.id === task.repositoryId)
        if (!repo) throw new HttpError(404, 'Repository not found')
        // A draft has no worktree yet; its files match the project it will start from.
        const cwd =
          canChangeTaskCheckout(task) && repo.kind !== 'scratch'
            ? repo.path
            : yield* serviceResult(s.checkouts.directory(input.id))
        return yield* serviceResult(s.projectFiles.search(cwd, input.query, 8, !!repo.kind))
      }
      if (
        method === 'POST' &&
        (path === '/api/tasks/files/list' ||
          path === '/api/tasks/files/directory' ||
          path === '/api/tasks/files/search-content' ||
          path === '/api/tasks/files/search-paths' ||
          path === '/api/tasks/files/spreadsheet' ||
          path === '/api/tasks/files/preview' ||
          path === '/api/tasks/files/read' ||
          path === '/api/tasks/files/write')
      ) {
        const input = decode(
          mutableStruct({
            id: idSchema,
            checkoutId: Schema.optional(idSchema),
            fresh: Schema.optional(Schema.Boolean),
            sheet: Schema.optional(maxValue(Schema.String, 200)),
            directory: Schema.optional(maxValue(Schema.String, 4000)),
            cursor: Schema.optional(maxValue(Schema.String, 100)),
            query: Schema.optional(maxValue(minValue(Schema.String, 1), 256)),
            caseSensitive: Schema.optional(Schema.Boolean),
            regex: Schema.optional(Schema.Boolean),
            pathGlob: Schema.optional(maxValue(Schema.String, 256)),
            path: Schema.optional(maxValue(minValue(Schema.String, 1), 4000)),
            contents: Schema.optional(maxValue(Schema.String, 1024 * 1024)),
            expectedContents: Schema.optional(maxValue(Schema.String, 1024 * 1024)),
            preview: Schema.optional(
              mutableStruct({
                startLine: Schema.optional(Schema.Number),
                maxBytes: Schema.optional(Schema.Number),
                cursor: Schema.optional(maxValue(Schema.String, 100)),
                format: Schema.optional(Schema.Literal('rtf')),
              }),
            ),
          }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.taskSummary(input.id)
        const link = input.checkoutId
          ? task.linkedCheckouts?.find((link) => link.id === input.checkoutId)
          : undefined
        if (input.checkoutId && !link) throw new HttpError(404, 'Linked checkout not found')
        if (path === '/api/tasks/files/write' && link?.access === 'read-only')
          throw new HttpError(403, 'This linked project is read-only')
        const repo = s.store
          .get()
          .repositories.find((item) => item.id === (link?.repositoryId ?? task.repositoryId))
        if (!repo) throw new HttpError(404, 'Repository not found')
        const browserRead =
          path === '/api/tasks/files/directory' ||
          path === '/api/tasks/files/search-content' ||
          path === '/api/tasks/files/search-paths'
        const cwd =
          !link && canChangeTaskCheckout(task) && repo.kind !== 'scratch'
            ? repo.path
            : browserRead
              ? yield* serviceResult(s.checkouts.fileDirectory(input.id, input.checkoutId))
              : link
                ? yield* serviceResult(s.checkouts.selectedDirectory(input.id, link.id))
                : yield* serviceResult(s.checkouts.directory(input.id))
        if (path === '/api/tasks/files/list')
          return yield* serviceResult(s.projectFiles.all(cwd, !!repo.kind, input.fresh))
        if (path === '/api/tasks/files/directory' || path === '/api/tasks/files/search-content') {
          return yield* runtimeOperation(async () => {
            const controller = new AbortController()
            const aborted = () => controller.abort()
            request.once('aborted', aborted)
            request.socket.once('close', aborted)
            try {
              if (path === '/api/tasks/files/directory')
                return await s.projectFiles.directory(
                  cwd,
                  input.directory,
                  input.cursor,
                  !!repo.kind,
                  controller.signal,
                )
              if (!input.query) throw new HttpError(400, 'Search text is required')
              return await s.projectFiles.contentSearch(
                cwd,
                input.query,
                !!repo.kind,
                controller.signal,
                {
                  caseSensitive: input.caseSensitive,
                  regex: input.regex,
                  pathGlob: input.pathGlob,
                },
              )
            } finally {
              request.off('aborted', aborted)
              request.socket.off('close', aborted)
            }
          })
        }
        if (path === '/api/tasks/files/search-paths') {
          if (!input.query) throw new HttpError(400, 'Search text is required')
          return yield* serviceResult(s.projectFiles.pathSearch(cwd, input.query, !!repo.kind))
        }
        if (!input.path) throw new HttpError(400, 'File path is required')
        const root = yield* serviceResult(repositoryPath(cwd))
        const filename = yield* serviceResult(
          safeFile(root, input.path, {
            dataDir: path.endsWith('/write') && !s.db.memory ? dirname(s.db.name) : undefined,
          }),
        )
        const details = yield* serviceResult(stat(filename))
        if (!details.isFile()) throw new HttpError(400, 'Choose a regular file')
        if (path === '/api/tasks/files/spreadsheet') {
          if (!isSpreadsheet(input.path))
            throw new HttpError(415, 'Choose an XLSX, XLS, ODS, CSV or TSV file.')
          const filePath = input.path
          return yield* runtimeOperation(async () => {
            const { handle } = await openContainedPreview(root, filePath)
            try {
              const info = await handle.stat()
              if (info.size > 8 * 1024 * 1024)
                throw new HttpError(413, 'Spreadsheet previews support files up to 8 MB.')
              const data = Buffer.alloc(Math.min(info.size + 1, 8 * 1024 * 1024 + 1))
              let length = 0
              while (length < data.length) {
                const { bytesRead } = await handle.read(data, length, data.length - length, length)
                if (!bytesRead) break
                length += bytesRead
              }
              if (length > info.size)
                throw new HttpError(409, 'Spreadsheet changed while reading. Try again.')
              return await spreadsheetPreview(data.subarray(0, length), input.sheet)
            } finally {
              await handle.close()
            }
          })
        }
        if (path === '/api/tasks/files/preview') {
          const filePath = input.path
          return yield* runtimeOperation(async () => {
            const { handle } = await openContainedPreview(root, filePath)
            try {
              const info = await handle.stat()
              return await createFilePreview(
                filePath,
                {
                  after: { hash: 'working', size: info.size, mode: '100644' },
                },
                async (_hash, limit) => {
                  const buffer = Buffer.alloc(Math.min(info.size, limit))
                  let total = 0
                  while (total < buffer.length) {
                    const { bytesRead } = await handle.read(
                      buffer,
                      total,
                      buffer.length - total,
                      total,
                    )
                    if (!bytesRead) break
                    total += bytesRead
                  }
                  return buffer.subarray(0, total)
                },
              )
            } finally {
              await handle.close()
            }
          })
        }
        if (path === '/api/tasks/files/read' && input.preview) {
          const filePath = input.path,
            preview = input.preview
          return yield* runtimeOperation(async () => {
            const { handle } = await openContainedPreview(root, filePath)
            try {
              return preview.format === 'rtf'
                ? await readRtfFile(handle, filePath)
                : await readBoundedFile(handle, filePath, preview)
            } finally {
              await handle.close()
            }
          })
        }
        const maxBytes = path === '/api/tasks/files/write' ? 1024 * 1024 : 100 * 1024 * 1024
        if (details.size > maxBytes)
          throw new HttpError(
            413,
            path === '/api/tasks/files/write'
              ? 'Only text files up to 1 MB can be edited'
              : 'Only text files up to 100 MB can be previewed',
          )
        if (path === '/api/tasks/files/write') {
          if (input.contents === undefined || input.expectedContents === undefined)
            throw new HttpError(400, 'File contents and original contents are required')
          if (input.contents.includes('\0'))
            throw new HttpError(415, 'Binary files cannot be edited')
          if (Buffer.byteLength(input.contents, 'utf8') > 1024 * 1024)
            throw new HttpError(413, 'Only text files up to 1 MB can be edited')
          const { path: name, contents, expectedContents } = input
          yield* s.tasks.withCheckoutEditEffect(
            root,
            runtimeOperation(() =>
              withFileWrite(filename, async () => {
                const target = await safeFile(root, name, {
                  dataDir: s.db.memory ? undefined : dirname(s.db.name),
                })
                if ((await stat(target)).size > maxBytes)
                  throw new HttpError(413, 'Only text files up to 1 MB can be edited')
                const bytes = await readFile(target)
                let current: string
                try {
                  current = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
                } catch {
                  throw new HttpError(415, 'Only UTF-8 files can be edited')
                }
                if (current.includes('\0'))
                  throw new HttpError(415, 'Binary files cannot be edited')
                if (current !== expectedContents)
                  throw new HttpError(409, 'File changed on disk. Reload it before saving.')
                await replaceFileContents(target, contents)
                s.lineAttributions.recordEdit({
                  checkoutId: input.checkoutId ?? input.id,
                  filePath: name,
                  nextText: contents,
                  author: 'human',
                })
              }),
            ),
          )
          return { path: name, contents }
        }
        const contents = yield* serviceResult(readFile(filename, 'utf8'))
        if (contents.includes('\0')) throw new HttpError(415, 'Binary files cannot be previewed')
        return { path: input.path, contents }
      }
      if (method === 'POST' && path === '/api/tasks/feedback/remove') {
        const input = decode(
          mutableStruct({ id: idSchema, messageId: idSchema }),
          yield* serviceResult(body(request)),
        )
        return yield* serviceResult(s.tasks.removeFeedback(input.id, input.messageId))
      }
      if (method === 'POST' && (path === '/api/tasks/run' || path === '/api/tasks/retry-failed')) {
        const { id, saveOnly } = decode(
          mutableStruct({
            id: idSchema,
            saveOnly: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        const targetId = id
        const task = s.store.taskSummary(targetId)
        const saving = task.runPhase === 'finalizing'
        if (saveOnly && !saving) return yield* serviceResult({ ok: true })
        // Run and Retry from a paired human are consent, like a message: they reset unattended
        // spend and start this thread now. An agent's request still waits at the limit.
        if (owner && !saving) {
          s.tasks.resetSpendLimit(targetId, undefined, true)
          s.decisionDeck.clearTaskPause(targetId)
        }
        const retryFailed =
          path === '/api/tasks/retry-failed' ||
          (task.status === 'failed' && !!task.preparation?.failed)
        yield* s.tasks.startEffect(
          targetId,
          saving,
          saving
            ? () => {
                const current = s.store.taskSummary(targetId)
                return (
                  current.runPhase === 'finalizing' &&
                  current.history.latestTurn?.id === task.history.latestTurn?.id
                )
              }
            : undefined,
          undefined,
          retryFailed,
        )
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/tasks/acknowledge-subagent-failure') {
        const input = decode(
          mutableStruct({ id: idSchema, key: maxValue(minValue(Schema.String, 64), 64) }),
          yield* serviceResult(body(request)),
        )
        acknowledgeSubagentFailure(s, input.id, input.key)
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/tasks/stop-agents') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            runToken: maxValue(Schema.String, 100000),
            childId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        yield* serviceResult(s.tasks.stopAgents(input.id, input.runToken, input.childId))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/tasks/native-thread') {
        const input = decode(nativeThreadReadSchema, yield* serviceResult(body(request)))
        return yield* serviceResult(s.tasks.nativeThread(input))
      }
      if (method === 'POST' && path === '/api/tasks/native-skills') {
        if (!owner) return []
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        const workspace = s.store.get()
        const task = workspace.tasks.find((task) => task.id === id)
        if (!task || task.replica || task.archivedAt) return []
        const repository = workspace.repositories.find(({ id }) => id === task.repositoryId)
        if (containerSandboxEnabled(taskContainerSandbox(task, s.defaults.get(), repository)))
          return []
        const agent = resolveTaskAgent(task, s.store.agentsFor(task.repositoryId))
        if (
          agent?.provider !== 'claude' &&
          agent?.provider !== 'opencode' &&
          agent?.provider !== 'acp'
        )
          return []
        const cwd = yield* serviceResult(s.checkouts.fileDirectory(id).catch(() => undefined))
        if (!cwd) return []
        const adapter = yield* serviceResult(s.agents.get(agent.provider))
        return yield* serviceResult(
          adapter.nativeSkills?.(agent, cwd, AbortSignal.timeout(5_000)) ?? Promise.resolve([]),
        )
      }
      if (method === 'POST' && path === '/api/tasks/cancel') {
        const input = decode(
          mutableStruct({ id: idSchema, runId: Schema.optional(idSchema) }),
          yield* serviceResult(body(request)),
        )
        if (!input.runId)
          throw new HttpError(
            409,
            'Update Dovo or refresh this thread before stopping its current run',
          )
        s.tasks.cancel(input.id, input.runId)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/tasks/new-session') {
        const { id } = decode(
          mutableStruct({
            id: idSchema,
          }),
          yield* serviceResult(body(request)),
        )
        if (s.store.taskSummary(id).status === 'running')
          throw new HttpError(409, 'Cancel the active turn first')
        s.store.updateTask(id, (t) => ({
          ...t,
          sessionId: undefined,
          sessionAgentId: undefined,
          consumedMessageIds: undefined,
          contextUsage: undefined,
        }))
        s.captainReceipts.bumpEpoch(id)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/tasks/compact') {
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        const task = s.store.taskSummary(id)
        if (!task.sessionId) throw new HttpError(409, 'Run the agent before compacting its session')
        s.tasks.requireIdle(id)
        if (task.queue?.length) throw new HttpError(409, 'Finish queued messages before compacting')
        return yield* s.tasks.sendEffect(id, randomUUID(), '/compact')
      }
      throw new HttpError(404, 'Endpoint not found')
    }),
  )
}
import { refreshTaskChanges } from '../../scm/git/task-changes.js'

export function taskLifecycle(
  s: Services,
  id: string,
  action: ThreadLifecycleAction,
  removeWorktrees?: boolean,
  deletionReservation?: symbol,
  beforeDelete?: () => void,
  keepDesktopData = false,
) {
  // A reservation this call takes for itself. Released when the call ends.
  let owned: { ids: string[]; reservation: symbol } | undefined
  return routeProgram(
    Effect.gen(function* () {
      // Missing deletes are successful retries after a lost response. They also retry file
      // cleanup that failed after the first deletion committed.
      if (action === 'delete' && !s.store.get().tasks.some((task) => task.id === id)) {
        yield* retryDeletedThreadFiles(s, id)
        return yield* serviceResult({
          ok: true,
        })
      }
      // Archive and delete await cleanup before and after they commit. Reserving the family makes
      // a restore, a start, an answer or a queued message fail with 409 in that window instead of
      // starting work that the cleanup then removes. The reservation ends with this call.
      if (action !== 'restore' && !deletionReservation) {
        const familyIds = [...threadFamily(s, id, action).ids]
        owned = { ids: familyIds, reservation: s.tasks.reserveDeletion(familyIds) }
      }
      const { ids, requireIdle, requireUnchanged } = threadFamily(
        s,
        id,
        action,
        deletionReservation ?? owned?.reservation,
      )
      requireIdle()
      if (action === 'archive' && [...ids].some((taskId) => s.store.taskSummary(taskId)?.bot))
        throw new HttpError(400, 'Bots cannot be archived. Pause the Bot in its settings.')
      if (action !== 'restore') {
        yield* releaseThreadResources(s, ids)
        requireUnchanged()
        requireIdle()
      }
      // Archive and delete retire side chats, pending questions and approvals, but only after
      // the thread records commit. A failed write leaves every input answerable. Restore does
      // not reopen them; the agent can ask again in a new turn.
      if (action === 'delete') {
        const cleanup = removeWorktrees ?? s.preferences.get().removeWorktreesOnThreadDelete
        // Retain older checkout identities before their owning threads disappear, even when cleanup is off.
        const worktrees = (yield* listWorktreesEffect(s)).worktrees
        const candidates = cleanup
          ? worktrees.filter((entry) => entry.threadIds.some((threadId) => ids.has(threadId)))
          : []
        // Listing involves Git I/O; make sure the family is unchanged and idle before deletion.
        requireUnchanged()
        requireIdle()
        for (const terminal of s.terminals.list())
          if (ids.has(terminal.taskId)) yield* serviceResult(s.terminals.close(terminal.id))
        beforeDelete?.()
        // Closing terminals awaits. Check again with no await before the commit, for any path
        // that starts work without checking the reservation.
        requireUnchanged()
        requireIdle()
        const deleted = s.store.get().tasks.filter((task) => ids.has(task.id))
        s.store.transaction(() => deleteThreadRecords(s, ids, keepDesktopData))
        retireDeletedThreadInputs(s, ids)
        yield* removeThreadSandboxes(s, ids)
        yield* removeDeletedThreadFiles(s, deleted)
        for (const entry of candidates) {
          if (
            entry.dirty ||
            entry.threadIds.some((threadId) =>
              s.store.get().tasks.some((task) => task.id === threadId),
            )
          )
            continue
          const result = yield* Effect.result(removeWorktreeEffect(s, entry.path, true))
          if (result._tag === 'Failure') {
            console.error(`Could not remove orphaned worktree ${entry.path}`, result.failure)
            s.activity.add(
              'command',
              entry.path,
              'Worktree kept: cleanup after thread deletion failed',
            )
          }
        }
      } else {
        const now = new Date().toISOString()
        s.store.update((workspace) => ({
          ...workspace,
          tasks: workspace.tasks.map((task) =>
            ids.has(task.id)
              ? {
                  ...task,
                  archived: action === 'archive',
                  autoSettled: undefined,
                  archivedAt: action === 'archive' ? (task.archivedAt ?? now) : undefined,
                  snoozedUntil: null,
                  quotaContinuation: undefined,
                  updatedAt: now,
                }
              : task,
          ),
        }))
        if (action === 'archive') {
          for (const taskId of ids) {
            s.titles.cancelSideChats(taskId)
            s.questions.cancelTask(taskId)
            s.approvals.cancelTask(taskId)
          }
          yield* removeThreadSandboxes(s, ids)
        }
      }
      return yield* serviceResult({
        ok: true,
      })
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (owned) s.tasks.releaseDeletion(owned.ids, owned.reservation)
        }),
      ),
    ),
  )
}
