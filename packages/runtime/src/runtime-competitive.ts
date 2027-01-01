import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  listQuarantinedKv,
  readQuarantinedJson,
  type QuarantinedKvRecord,
} from './storage/kv-quarantine.js'
import type Database from 'better-sqlite3'
import {
  applyEditedApprovalArgs,
  canDispatchWithStagedAttachments,
  canHotSwapSwarmModel,
  classifyWebMcpRisk,
  evaluateAsyncHookExit,
  evaluatePluginSourcePolicy,
  extractSwarmMentions,
  formatAuditTrailCsv,
  formatSubdirInstructionBlock,
  planDynamicWorkflowResume,
  planSelectiveCompaction,
  SubdirInstructionTracker,
  summarizeAutomationRun,
  transitionBotAskState,
  type AuditTrailRow,
  type AutomationRunAction,
  type AutomationRunSummary,
  type BotAskRecord,
  type CarriedTurnState,
  type ChildWakeupEvent,
  type CodeModeSecurityConfig,
  type DynamicWorkflowRun,
  type HostUserProfile,
  type HtmlArtifactAnnotation,
  type LocalNeuralTtsConfig,
  type ManagedHookEntry,
  type ModelsDevEntry,
  type MtlsClientCertConfig,
  type OrchestratorPreset,
  type OsSandboxFilesystemPolicy,
  type OtlpExportConfig,
  type PluginSourcePolicy,
  type PreservedSubagent,
  type SelectiveCompactionDirection,
  type SelectiveCompactionRecord,
  type SidecarConfig,
  type SidecarStatus,
  type SmartApprovalTimeoutConfig,
  type StagedAttachment,
  type SwarmBoardPost,
  type SwarmMember,
  type SwarmSession,
  type WebMcpTool,
} from '@dovo/protocol'
import { HttpError } from './errors.js'
import { LocalOtlpExporter } from './diagnostics/otlp-exporter.js'
import { SidecarSupervisor } from './sidecars/supervisor.js'

const DEFAULT_MODELS_DEV_CATALOG: readonly ModelsDevEntry[] = [
  {
    id: 'claude-sonnet-5-6',
    provider: 'claude',
    canonicalModel: 'anthropic/claude-sonnet-5-6',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    inputCostPerMillionUsd: 2,
    outputCostPerMillionUsd: 10,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'claude-opus-5-6',
    provider: 'claude',
    canonicalModel: 'anthropic/claude-opus-5-6',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    inputCostPerMillionUsd: 4,
    outputCostPerMillionUsd: 20,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'claude-sonnet-5.5',
    provider: 'claude',
    canonicalModel: 'anthropic/claude-sonnet-5.5',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    inputCostPerMillionUsd: 2,
    outputCostPerMillionUsd: 10,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'claude-opus-5.5',
    provider: 'claude',
    canonicalModel: 'anthropic/claude-opus-5.5',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    inputCostPerMillionUsd: 4,
    outputCostPerMillionUsd: 20,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'gpt-5.6',
    provider: 'codex',
    canonicalModel: 'openai/gpt-5.6',
    contextWindow: 400_000,
    maxOutputTokens: 128_000,
    inputCostPerMillionUsd: 2.5,
    outputCostPerMillionUsd: 10,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'gemini-4-helium',
    provider: 'acp',
    canonicalModel: 'google/gemini-4-helium',
    contextWindow: 512_000,
    maxOutputTokens: 65_536,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'gemini-helium',
    provider: 'acp',
    canonicalModel: 'google/gemini-helium',
    contextWindow: 512_000,
    maxOutputTokens: 65_536,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'gemini-4-neon',
    provider: 'acp',
    canonicalModel: 'google/gemini-4-neon',
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    inputCostPerMillionUsd: 1.5,
    outputCostPerMillionUsd: 8,
    supportsVision: true,
    supportsReasoning: true,
    supportsTools: true,
  },
]

/** Unified SQLite-backed store for all 59 competitive & architectural capabilities. */
export class CompetitiveRuntimeStore {
  readonly otlp = new LocalOtlpExporter()
  readonly sidecarSupervisor = new SidecarSupervisor()
  private readonly subdirTrackers = new Map<string, SubdirInstructionTracker>()
  private readonly webMcpToolsByTab = new Map<string, WebMcpTool[]>()
  private readonly carriedTurns = new Map<string, CarriedTurnState>()
  private readonly streamEvents = new Map<string, Array<{ eventId: number; payload: unknown }>>()
  private readonly sidecarStatuses = new Map<string, SidecarStatus>()
  private readonly sidecarEvents: Array<{ sidecarId: string; event: unknown; at: string }> = []

  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS competitive_kv (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `)
    const savedOtlp = this.readKv<OtlpExportConfig | undefined>('otlp_export_config', undefined)
    if (savedOtlp) {
      try {
        this.otlp.setConfig(savedOtlp)
      } catch {
        // Ignore invalid persisted URL; keep default config.
      }
    }
  }

  setOtlpConfig(config: OtlpExportConfig): OtlpExportConfig {
    const saved = this.otlp.setConfig(config)
    this.writeKv('otlp_export_config', saved)
    return saved
  }

  private readKv<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT payload FROM competitive_kv WHERE key = ?').get(key) as
      | { payload: string }
      | undefined
    if (!row) return fallback
    return readQuarantinedJson(this.db, 'competitive_kv', key, row.payload, fallback)
  }

  listCorruptedKv(): QuarantinedKvRecord[] {
    return listQuarantinedKv(this.db, 'competitive_kv')
  }

  private writeKv(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO competitive_kv (key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), new Date().toISOString())
  }

  // ---- #2 Staged background attachment uploads ----
  listStagedAttachments(draftId: string): StagedAttachment[] {
    return this.readKv<StagedAttachment[]>(`staged:${draftId}`, [])
  }

  upsertStagedAttachment(input: {
    clientAttachmentId: string
    draftId: string
    taskId?: string
    name: string
    mimeType: string
    sizeBytes: number
    isDirectory?: boolean
    state: StagedAttachment['state']
    error?: string
  }): {
    attachment: StagedAttachment
    dispatch: ReturnType<typeof canDispatchWithStagedAttachments>
  } {
    const now = new Date().toISOString()
    const list = this.listStagedAttachments(input.draftId)
    const existing = list.find((item) => item.clientAttachmentId === input.clientAttachmentId)
    const attachment: StagedAttachment = {
      id: existing?.id ?? randomUUID(),
      clientAttachmentId: input.clientAttachmentId,
      draftId: input.draftId,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      ...(input.isDirectory ? { isDirectory: true } : {}),
      state: input.state,
      ...(input.error ? { error: input.error } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    const next = [
      ...list.filter((item) => item.clientAttachmentId !== input.clientAttachmentId),
      attachment,
    ]
    this.writeKv(`staged:${input.draftId}`, next)
    return { attachment, dispatch: canDispatchWithStagedAttachments(next) }
  }

  // ---- #4 Editable approval args & #15 Smart approval timeout ----
  applyApprovalEdits(
    original: Record<string, unknown>,
    allowedKeys: readonly string[],
    edits?: Record<string, string | boolean | number>,
  ) {
    return applyEditedApprovalArgs(original, allowedKeys, edits)
  }

  getSmartApprovalTimeout(): SmartApprovalTimeoutConfig {
    return this.readKv<SmartApprovalTimeoutConfig>('smart_approval_timeout', {
      enabled: false,
      timeoutSeconds: 300,
      maxConsecutiveTimeouts: 3,
    })
  }

  setSmartApprovalTimeout(config: SmartApprovalTimeoutConfig): SmartApprovalTimeoutConfig {
    this.writeKv('smart_approval_timeout', config)
    return config
  }

  // ---- #6 Selective Rewind Compaction (reversible) ----
  listSelectiveCompactions(taskId: string): SelectiveCompactionRecord[] {
    return this.readKv<SelectiveCompactionRecord[]>(`selcompact:${taskId}`, [])
  }

  createSelectiveCompaction(input: {
    id?: string
    taskId: string
    messageIds: readonly string[]
    anchorMessageId: string
    direction: SelectiveCompactionDirection
    summaryText: string
    instructions?: string
  }): { record: SelectiveCompactionRecord; keptIds: string[] } {
    const plan = planSelectiveCompaction(input.messageIds, input.anchorMessageId, input.direction)
    if (!plan) throw new HttpError(404, 'Anchor message not found in thread.')
    const record: SelectiveCompactionRecord = {
      id: input.id ?? randomUUID(),
      taskId: input.taskId,
      anchorMessageId: input.anchorMessageId,
      direction: input.direction,
      replacedMessageIds: plan.replacedIds,
      summaryText: input.summaryText,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      restored: false,
      createdAt: new Date().toISOString(),
    }
    const list = [...this.listSelectiveCompactions(input.taskId), record]
    this.writeKv(`selcompact:${input.taskId}`, list)
    return { record, keptIds: plan.keptIds }
  }

  restoreSelectiveCompaction(taskId: string, compactionId: string): SelectiveCompactionRecord {
    const list = this.listSelectiveCompactions(taskId)
    const idx = list.findIndex((r) => r.id === compactionId)
    if (idx < 0) throw new HttpError(404, 'Compaction record not found.')
    const updated: SelectiveCompactionRecord = { ...list[idx]!, restored: true }
    const next = list.map((r, i) => (i === idx ? updated : r))
    this.writeKv(`selcompact:${taskId}`, next)
    return updated
  }

  markSelectiveCompactionRestored(taskId: string, compactionId: string): void {
    const list = this.listSelectiveCompactions(taskId)
    const idx = list.findIndex((r) => r.id === compactionId)
    if (idx < 0 || list[idx]?.restored) return
    const next = list.map((r, i) => (i === idx ? { ...r, restored: true } : r))
    this.writeKv(`selcompact:${taskId}`, next)
  }

  // ---- #26 HTML artifact annotations ----
  listArtifactAnnotations(artifactId: string): HtmlArtifactAnnotation[] {
    return this.readKv<HtmlArtifactAnnotation[]>(`artifact_ann:${artifactId}`, [])
  }

  addArtifactAnnotation(input: {
    artifactId: string
    selectedText: string
    selectorHint?: string
    comment: string
  }): HtmlArtifactAnnotation {
    const entry: HtmlArtifactAnnotation = {
      id: randomUUID(),
      artifactId: input.artifactId,
      selectedText: input.selectedText,
      ...(input.selectorHint ? { selectorHint: input.selectorHint } : {}),
      comment: input.comment,
      createdAt: new Date().toISOString(),
    }
    const next = [...this.listArtifactAnnotations(input.artifactId), entry]
    this.writeKv(`artifact_ann:${input.artifactId}`, next)
    return entry
  }

  // ---- #29 Browser Workspace WebMCP ----
  registerWebMcpTools(tabId: string, tools: readonly WebMcpTool[]): WebMcpTool[] {
    const copy = [...tools]
    this.webMcpToolsByTab.set(tabId, copy)
    return copy
  }

  listWebMcpTools(tabId: string): Array<WebMcpTool & ReturnType<typeof classifyWebMcpRisk>> {
    const list = this.webMcpToolsByTab.get(tabId) ?? []
    return list.map((tool) => ({ ...tool, ...classifyWebMcpRisk(tool) }))
  }

  // ---- #32 Dual-Model Orchestrator Preset ----
  getOrchestratorPreset(scopeKey = 'global'): OrchestratorPreset {
    return this.readKv<OrchestratorPreset>(`orchestrator:${scopeKey}`, {
      enabled: false,
      planner: { provider: 'claude', model: 'claude-opus-5-6', effort: 'high' },
      executor: { provider: 'claude', model: 'claude-sonnet-5-6', effort: 'medium' },
      escalateOnTestFailure: true,
      maxExecutorStepsPerPlan: 12,
    })
  }

  setOrchestratorPreset(preset: OrchestratorPreset, scopeKey = 'global'): OrchestratorPreset {
    this.writeKv(`orchestrator:${scopeKey}`, preset)
    return preset
  }

  // ---- #33 Scriptable Dynamic Workflows (/run-workflow) ----
  listDynamicWorkflows(taskId?: string): DynamicWorkflowRun[] {
    const all = this.readKv<DynamicWorkflowRun[]>('dynamic_workflows', [])
    return taskId ? all.filter((w) => w.taskId === taskId) : all
  }

  createDynamicWorkflow(input: {
    taskId: string
    title: string
    script: string
    phases: DynamicWorkflowRun['phases']
    agents: DynamicWorkflowRun['agents']
    savedTemplateName?: string
  }): DynamicWorkflowRun {
    const now = new Date().toISOString()
    const run: DynamicWorkflowRun = {
      id: randomUUID(),
      taskId: input.taskId,
      title: input.title,
      script: input.script,
      approved: false,
      status: 'awaiting_approval',
      phases: [...input.phases],
      agents: [...input.agents],
      ...(input.savedTemplateName ? { savedTemplateName: input.savedTemplateName } : {}),
      createdAt: now,
      updatedAt: now,
    }
    const next = [...this.listDynamicWorkflows(), run]
    this.writeKv('dynamic_workflows', next)
    return run
  }

  approveDynamicWorkflow(id: string): DynamicWorkflowRun {
    const all = this.listDynamicWorkflows()
    const found = all.find((w) => w.id === id)
    if (!found) throw new HttpError(404, 'Dynamic workflow not found.')
    const updated: DynamicWorkflowRun = {
      ...found,
      approved: true,
      status: 'running',
      updatedAt: new Date().toISOString(),
    }
    this.writeKv(
      'dynamic_workflows',
      all.map((w) => (w.id === id ? updated : w)),
    )
    return updated
  }

  resumeDynamicWorkflow(id: string): {
    run: DynamicWorkflowRun
    plan: ReturnType<typeof planDynamicWorkflowResume>
  } {
    const all = this.listDynamicWorkflows()
    const found = all.find((w) => w.id === id)
    if (!found) throw new HttpError(404, 'Dynamic workflow not found.')
    const plan = planDynamicWorkflowResume(found)
    const updated: DynamicWorkflowRun = {
      ...found,
      status: 'running',
      agents: found.agents.map((a) =>
        plan.rerunAgentIds.includes(a.id) ? { ...a, state: 'pending', error: undefined } : a,
      ),
      updatedAt: new Date().toISOString(),
    }
    this.writeKv(
      'dynamic_workflows',
      all.map((w) => (w.id === id ? updated : w)),
    )
    return { run: updated, plan }
  }

  // ---- #34 Shared-Board Swarms (/swarm) ----
  listSwarms(taskId?: string): SwarmSession[] {
    const all = this.readKv<SwarmSession[]>('swarms', [])
    return taskId ? all.filter((s) => s.taskId === taskId) : all
  }

  createSwarm(input: { taskId: string; title: string; members: SwarmMember[] }): SwarmSession {
    const now = new Date().toISOString()
    const session: SwarmSession = {
      id: randomUUID(),
      taskId: input.taskId,
      title: input.title,
      members: [...input.members],
      posts: [],
      createdAt: now,
      updatedAt: now,
    }
    this.writeKv('swarms', [...this.listSwarms(), session])
    return session
  }

  postToSwarm(
    swarmId: string,
    author: string,
    body: string,
  ): {
    session: SwarmSession
    post: SwarmBoardPost
    wokenMembers: string[]
  } {
    const all = this.listSwarms()
    const found = all.find((s) => s.id === swarmId)
    if (!found) throw new HttpError(404, 'Swarm not found.')
    const mentions = extractSwarmMentions(
      body,
      found.members.filter((m) => m.state !== 'killed').map((m) => m.name),
    )
    const post: SwarmBoardPost = {
      id: randomUUID(),
      author,
      mentions,
      body,
      createdAt: new Date().toISOString(),
    }
    const wokenMembers: string[] = []
    const nextMembers = found.members.map((m) => {
      if (mentions.includes(m.name) && (m.state === 'waiting' || m.state === 'stopped')) {
        wokenMembers.push(m.name)
        return { ...m, state: 'working' as const }
      }
      return m
    })
    const updated: SwarmSession = {
      ...found,
      members: nextMembers,
      posts: [...found.posts, post],
      updatedAt: post.createdAt,
    }
    this.writeKv(
      'swarms',
      all.map((s) => (s.id === swarmId ? updated : s)),
    )
    return { session: updated, post, wokenMembers }
  }

  swapSwarmMemberModel(swarmId: string, memberName: string, nextModel: string): SwarmSession {
    const all = this.listSwarms()
    const found = all.find((s) => s.id === swarmId)
    if (!found) throw new HttpError(404, 'Swarm not found.')
    const target = found.members.find((m) => m.name === memberName)
    if (!target) throw new HttpError(404, `Swarm member "${memberName}" not found.`)
    const check = canHotSwapSwarmModel(target)
    if (!check.allowed) throw new HttpError(409, check.reason ?? 'Cannot swap model now.')
    const updated: SwarmSession = {
      ...found,
      members: found.members.map((m) => (m.name === memberName ? { ...m, model: nextModel } : m)),
      updatedAt: new Date().toISOString(),
    }
    this.writeKv(
      'swarms',
      all.map((s) => (s.id === swarmId ? updated : s)),
    )
    return updated
  }

  // ---- #35 Preserved failed subagents & #36 Child completion wakeups ----
  listPreservedSubagents(parentTaskId?: string): PreservedSubagent[] {
    const all = this.readKv<PreservedSubagent[]>('preserved_subagents', [])
    return parentTaskId ? all.filter((s) => s.parentTaskId === parentTaskId) : all
  }

  preserveFailedSubagent(
    entry: Omit<PreservedSubagent, 'preservedAt' | 'resumedCount'>,
  ): PreservedSubagent {
    const all = this.listPreservedSubagents()
    const saved: PreservedSubagent = {
      ...entry,
      preservedAt: new Date().toISOString(),
      resumedCount: 0,
    }
    this.writeKv('preserved_subagents', [
      ...all.filter((s) => s.subagentId !== entry.subagentId),
      saved,
    ])
    return saved
  }

  markSubagentResumed(subagentId: string): PreservedSubagent {
    const all = this.listPreservedSubagents()
    const found = all.find((s) => s.subagentId === subagentId)
    if (!found) throw new HttpError(404, 'Preserved subagent not found.')
    const updated: PreservedSubagent = { ...found, resumedCount: found.resumedCount + 1 }
    this.writeKv(
      'preserved_subagents',
      all.map((s) => (s.subagentId === subagentId ? updated : s)),
    )
    return updated
  }

  recordChildWakeup(event: Omit<ChildWakeupEvent, 'at'>): ChildWakeupEvent {
    const list = this.readKv<ChildWakeupEvent[]>('child_wakeups', [])
    const saved: ChildWakeupEvent = { ...event, at: new Date().toISOString() }
    this.writeKv('child_wakeups', [...list.slice(-199), saved])
    return saved
  }

  listChildWakeups(parentTaskId?: string): ChildWakeupEvent[] {
    const list = this.readKv<ChildWakeupEvent[]>('child_wakeups', [])
    return parentTaskId ? list.filter((e) => e.parentTaskId === parentTaskId) : list
  }

  // ---- #38 Bot Asks Ledger & #39 Automation Run History Summaries ----
  listBotAsks(botId?: string): BotAskRecord[] {
    const all = this.readKv<BotAskRecord[]>('bot_asks', [])
    return botId ? all.filter((a) => a.botId === botId) : all
  }

  createBotAsk(input: { botId: string; taskId: string; prompt: string }): BotAskRecord {
    const record: BotAskRecord = {
      id: randomUUID(),
      botId: input.botId,
      taskId: input.taskId,
      prompt: input.prompt,
      state: 'waiting',
      createdAt: new Date().toISOString(),
    }
    this.writeKv('bot_asks', [...this.listBotAsks(), record])
    return record
  }

  updateBotAsk(
    id: string,
    nextState: 'answered' | 'delivered' | 'dismissed',
    answerText?: string,
  ): BotAskRecord {
    const all = this.listBotAsks()
    const found = all.find((a) => a.id === id)
    if (!found) throw new HttpError(404, 'Bot ask not found.')
    const updated = transitionBotAskState(found, nextState, new Date().toISOString(), answerText)
    this.writeKv(
      'bot_asks',
      all.map((a) => (a.id === id ? updated : a)),
    )
    return updated
  }

  saveAutomationRunSummary(
    runId: string,
    automationId: string,
    actions: readonly AutomationRunAction[],
  ): AutomationRunSummary {
    const summary = summarizeAutomationRun(runId, automationId, actions)
    const all = this.readKv<Record<string, AutomationRunSummary>>('automation_run_summaries', {})
    all[runId] = summary
    this.writeKv('automation_run_summaries', all)
    return summary
  }

  getAutomationRunSummary(runId: string): AutomationRunSummary | undefined {
    const all = this.readKv<Record<string, AutomationRunSummary>>('automation_run_summaries', {})
    return all[runId]
  }

  // ---- #40 Declarative Supervised Sidecars ----
  listSidecars(): Array<{ config: SidecarConfig; status: SidecarStatus }> {
    const configs = this.readKv<SidecarConfig[]>('sidecars', [])
    return configs.map((config) => ({
      config,
      status: this.sidecarStatuses.get(config.id) ?? {
        id: config.id,
        state: !config.trusted ? 'untrusted' : config.enabled ? 'running' : 'stopped',
        restartCount: 0,
      },
    }))
  }

  upsertSidecar(config: SidecarConfig): { config: SidecarConfig; status: SidecarStatus } {
    const list = this.readKv<SidecarConfig[]>('sidecars', [])
    const next = [...list.filter((c) => c.id !== config.id), config]
    this.writeKv('sidecars', next)
    const status = this.sidecarSupervisor.reconcile(config)
    this.sidecarStatuses.set(config.id, status)
    return { config, status }
  }

  dispose(): void {
    this.sidecarSupervisor.dispose()
  }

  ingestSidecarEvent(sidecarId: string, event: unknown): { accepted: boolean; at: string } {
    const found = this.readKv<SidecarConfig[]>('sidecars', []).find((c) => c.id === sidecarId)
    if (!found || !found.trusted || !found.enabled) {
      throw new HttpError(403, `Sidecar "${sidecarId}" is not trusted and enabled.`)
    }
    const at = new Date().toISOString()
    this.sidecarEvents.push({ sidecarId, event, at })
    if (this.sidecarEvents.length > 200) this.sidecarEvents.shift()
    const prev = this.sidecarStatuses.get(sidecarId)
    this.sidecarStatuses.set(sidecarId, {
      id: sidecarId,
      state: 'running',
      restartCount: prev?.restartCount ?? 0,
      lastEventAt: at,
    })
    return { accepted: true, at }
  }

  // ---- #41 Host User Profile, #43 Neural TTS, #44 Audit CSV ----
  getHostUserProfile(): HostUserProfile {
    return this.readKv<HostUserProfile>('host_user_profile', {
      aboutMe: '',
      globalAgentRules: '',
      updatedAt: new Date(0).toISOString(),
    })
  }

  setHostUserProfile(input: { aboutMe: string; globalAgentRules: string }): HostUserProfile {
    const saved: HostUserProfile = {
      aboutMe: input.aboutMe,
      globalAgentRules: input.globalAgentRules,
      updatedAt: new Date().toISOString(),
    }
    this.writeKv('host_user_profile', saved)
    return saved
  }

  getLocalNeuralTtsConfig(): LocalNeuralTtsConfig {
    return this.readKv<LocalNeuralTtsConfig>('local_neural_tts', {
      engine: 'system',
      voiceId: 'default',
      gainDb: 0,
      speed: 1,
    })
  }

  setLocalNeuralTtsConfig(config: LocalNeuralTtsConfig): LocalNeuralTtsConfig {
    this.writeKv('local_neural_tts', config)
    return config
  }

  exportAuditCsv(rows: readonly AuditTrailRow[]): string {
    return formatAuditTrailCsv(rows)
  }

  // ---- #46 Lazy Subdir Instructions, #49 models.dev, #50 Managed Hooks, #52 Plugin Policy ----
  claimLazySubdirInstructions(
    sessionKey: string,
    ancestorPaths: readonly string[],
    candidates: readonly { path: string; content: string }[],
  ): { block: string; deliveredPaths: string[] } {
    let tracker = this.subdirTrackers.get(sessionKey)
    if (!tracker) {
      tracker = new SubdirInstructionTracker(ancestorPaths)
      this.subdirTrackers.set(sessionKey, tracker)
    }
    const fresh = tracker.claimNewInstructions(candidates)
    return {
      block: formatSubdirInstructionBlock(fresh),
      deliveredPaths: fresh.map((f) => f.path),
    }
  }

  listModelsDevCatalog(): ModelsDevEntry[] {
    const custom = this.readKv<ModelsDevEntry[]>('models_dev_catalog', [])
    const merged = new Map<string, ModelsDevEntry>()
    for (const item of DEFAULT_MODELS_DEV_CATALOG) merged.set(`${item.provider}:${item.id}`, item)
    for (const item of custom) merged.set(`${item.provider}:${item.id}`, item)
    return [...merged.values()]
  }

  upsertModelsDevEntries(entries: readonly ModelsDevEntry[]): ModelsDevEntry[] {
    const existing = this.readKv<ModelsDevEntry[]>('models_dev_catalog', [])
    const map = new Map(existing.map((e) => [`${e.provider}:${e.id}`, e]))
    for (const e of entries) map.set(`${e.provider}:${e.id}`, e)
    const next = [...map.values()]
    this.writeKv('models_dev_catalog', next)
    return this.listModelsDevCatalog()
  }

  listManagedHooks(): ManagedHookEntry[] {
    return this.readKv<ManagedHookEntry[]>('managed_hooks', [])
  }

  upsertManagedHook(entry: ManagedHookEntry): ManagedHookEntry[] {
    const next = [...this.listManagedHooks().filter((h) => h.id !== entry.id), entry]
    this.writeKv('managed_hooks', next)
    return next
  }

  removeManagedHook(id: string): ManagedHookEntry[] {
    const next = this.listManagedHooks().filter((h) => h.id !== id)
    this.writeKv('managed_hooks', next)
    return next
  }

  async runManagedHooks(
    event: ManagedHookEntry['event'],
    context: { taskId: string; cwd?: string; status?: string },
  ): Promise<
    Array<{
      hookId: string
      exitCode: number
      notifyUser: boolean
      sendToAgent: boolean
      message?: string
    }>
  > {
    const matching = this.listManagedHooks().filter((h) => h.enabled && h.event === event)
    if (!matching.length) return []
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
    const runOne = (hook: ManagedHookEntry) =>
      new Promise<{
        hookId: string
        exitCode: number
        notifyUser: boolean
        sendToAgent: boolean
        message?: string
      }>((resolve) => {
        const args =
          process.platform === 'win32' ? ['/d', '/c', hook.command] : ['-c', hook.command]
        execFile(
          shell,
          args,
          {
            cwd: context.cwd || undefined,
            timeout: 10_000,
            maxBuffer: 256 * 1024,
            env: {
              ...process.env,
              DOVO_HOOK_EVENT: event,
              DOVO_TASK_ID: context.taskId,
              ...(context.status ? { DOVO_TURN_STATUS: context.status } : {}),
            },
          },
          (error, stdout, stderr) => {
            const exitCode =
              error &&
              typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
                ? Number((error as NodeJS.ErrnoException & { code?: unknown }).code)
                : error
                  ? 1
                  : 0
            const verdict = evaluateAsyncHookExit({
              exitCode,
              stdout: String(stdout ?? ''),
              stderr: String(stderr ?? error?.message ?? ''),
            })
            resolve({ hookId: hook.id, exitCode, ...verdict })
          },
        )
      })
    const results: Array<{
      hookId: string
      exitCode: number
      notifyUser: boolean
      sendToAgent: boolean
      message?: string
    }> = []
    for (const hook of matching) {
      if (hook.async) {
        void runOne(hook)
      } else {
        results.push(await runOne(hook))
      }
    }
    return results
  }

  getPluginSourcePolicy(): PluginSourcePolicy {
    return this.readKv<PluginSourcePolicy>('plugin_source_policy', { allow: [], deny: [] })
  }

  setPluginSourcePolicy(policy: PluginSourcePolicy): PluginSourcePolicy {
    this.writeKv('plugin_source_policy', policy)
    return policy
  }

  verifyPluginSource(spec: string) {
    return evaluatePluginSourcePolicy(spec, this.getPluginSourcePolicy())
  }

  // ---- #54 Carried-turn restart recovery & resumable lastSeenEventId cursor ----
  recordCarriedTurn(state: Omit<CarriedTurnState, 'updatedAt'>): CarriedTurnState {
    const saved: CarriedTurnState = { ...state, updatedAt: new Date().toISOString() }
    this.carriedTurns.set(state.taskId, saved)
    this.writeKv(`carried_turn:${state.taskId}`, saved)
    return saved
  }

  getCarriedTurn(taskId: string): CarriedTurnState | undefined {
    return (
      this.carriedTurns.get(taskId) ??
      this.readKv<CarriedTurnState | undefined>(`carried_turn:${taskId}`, undefined)
    )
  }

  appendStreamEvent(taskId: string, payload: unknown): number {
    const list = this.streamEvents.get(taskId) ?? []
    const eventId = (list.at(-1)?.eventId ?? 0) + 1
    list.push({ eventId, payload })
    if (list.length > 500) list.shift()
    this.streamEvents.set(taskId, list)
    return eventId
  }

  replayStreamEventsSince(taskId: string, lastSeenEventId: number) {
    const list = this.streamEvents.get(taskId) ?? []
    return list.filter((e) => e.eventId > lastSeenEventId)
  }

  // ---- #57 Security configs (mTLS, per-OS sandbox filesystem rules, Code Mode JIT) ----
  getSecurityHardeningConfig(): {
    mtls: MtlsClientCertConfig
    osSandboxFilesystem: OsSandboxFilesystemPolicy
    codeMode: CodeModeSecurityConfig
  } {
    return this.readKv('security_hardening_config', {
      mtls: { enabled: false, certPath: '', keyPath: '' },
      osSandboxFilesystem: { darwin: [], linux: [], win32: [] },
      codeMode: { disableV8Jit: false },
    })
  }

  setSecurityHardeningConfig(config: {
    mtls: MtlsClientCertConfig
    osSandboxFilesystem: OsSandboxFilesystemPolicy
    codeMode: CodeModeSecurityConfig
  }) {
    this.writeKv('security_hardening_config', config)
    return config
  }
}
