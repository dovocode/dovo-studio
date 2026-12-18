import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, strictStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 500)
const relPath = maxValue(minValue(Schema.String, 1), 2000)

// ---------------------------------------------------------------------------
// 1. Mid-Thread Harness Switching & Auto-Failover
// ---------------------------------------------------------------------------

export const harnessSwitchRequestSchema = strictStruct({
  taskId: id,
  targetAgentId: Schema.optional(id),
  targetProvider: Schema.optional(shortText),
  targetModel: Schema.optional(shortText),
  reason: Schema.optional(shortText),
  lastVerifySummary: Schema.optional(maxValue(Schema.String, 2000)),
  autoFailover: Schema.optional(Schema.Boolean),
})
export type HarnessSwitchRequest = Schema.Schema.Type<typeof harnessSwitchRequestSchema>

export interface HarnessHandoffPacket {
  taskId: string
  title: string
  fromAgentId: string
  toAgentId: string
  reason: string
  changedFiles: string[]
  recentDecisions: string[]
  lastVerifySummary?: string
  handoffPrompt: string
}

export interface HarnessSwitchRecord {
  id: string
  taskId: string
  fromAgentId: string
  toAgentId: string
  previousSessionId?: string
  previousModelOverride?: string
  hadModelOverride?: boolean
  previousProviderLock?: string
  targetModel?: string
  reason: string
  handoffPrompt: string
  reverted: boolean
  createdAt: string
}

export function buildHarnessHandoffPacket(input: {
  taskId: string
  title: string
  fromAgentId: string
  toAgentId: string
  reason?: string
  changedFiles: readonly string[]
  recentMessages: readonly { role: string; text: string }[]
  lastVerifySummary?: string
}): HarnessHandoffPacket {
  const reason = input.reason?.trim() || 'Manual mid-thread harness switch'
  const recentDecisions = input.recentMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-4)
    .map((m) => `[${m.role}] ${m.text.replace(/\s+/g, ' ').trim().slice(0, 220)}`)
  const files = input.changedFiles.slice(0, 25)
  const lines = [
    `[Mid-Thread Harness Handoff: ${input.fromAgentId} -> ${input.toAgentId}]`,
    `Task: ${input.title}`,
    `Reason: ${reason}`,
    files.length ? `Modified files (${files.length}): ${files.join(', ')}` : 'Modified files: none',
    ...(input.lastVerifySummary
      ? [`Latest verification: ${input.lastVerifySummary.slice(0, 500)}`]
      : []),
    ...(recentDecisions.length ? ['Recent context:', ...recentDecisions.map((d) => `- ${d}`)] : []),
    'Continue directly on the existing checkout without redoing completed edits.',
  ]
  return {
    taskId: input.taskId,
    title: input.title,
    fromAgentId: input.fromAgentId,
    toAgentId: input.toAgentId,
    reason,
    changedFiles: files,
    recentDecisions,
    ...(input.lastVerifySummary ? { lastVerifySummary: input.lastVerifySummary } : {}),
    handoffPrompt: lines.join('\n'),
  }
}

// ---------------------------------------------------------------------------
// 2. Point-and-Fix Visual Bridge (Device Hub + Browser -> Exact Code Fix)
// ---------------------------------------------------------------------------

export const visualFixAnnotationSchema = strictStruct({
  taskId: id,
  source: Schema.Literals(['device', 'browser']),
  note: maxValue(minValue(Schema.String, 1), 2000),
  x: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  ),
  y: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  ),
  width: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  ),
  height: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
  ),
  url: Schema.optional(maxValue(Schema.String, 2000)),
  deviceId: Schema.optional(id),
  selector: Schema.optional(shortText),
  accessibilityLabel: Schema.optional(shortText),
  screenshotPath: Schema.optional(relPath),
  candidateFiles: Schema.optional(mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(20)))),
})
export type VisualFixAnnotation = Schema.Schema.Type<typeof visualFixAnnotationSchema>

export function buildPointAndFixPrompt(
  annotation: VisualFixAnnotation,
  resolvedFiles: readonly string[] = [],
): string {
  const box =
    annotation.x !== undefined && annotation.y !== undefined
      ? `region=(${annotation.x}, ${annotation.y}${annotation.width !== undefined && annotation.height !== undefined ? `, ${annotation.width}x${annotation.height}` : ''}) in 0-1000 normalized coordinates`
      : undefined
  const files = [...new Set([...(annotation.candidateFiles ?? []), ...resolvedFiles])].slice(0, 10)
  return [
    `[Point-and-Fix Visual Bug Report (${annotation.source})]`,
    `User note: ${annotation.note.trim()}`,
    ...(annotation.url ? [`URL: ${annotation.url}`] : []),
    ...(annotation.deviceId ? [`Device: ${annotation.deviceId}`] : []),
    ...(box ? [`Annotated target: ${box}`] : []),
    ...(annotation.selector ? [`DOM selector: ${annotation.selector}`] : []),
    ...(annotation.accessibilityLabel ? [`UI label: ${annotation.accessibilityLabel}`] : []),
    ...(annotation.screenshotPath ? [`Screenshot: ${annotation.screenshotPath}`] : []),
    ...(files.length ? [`Likely source files: ${files.join(', ')}`] : []),
    'Inspect the targeted component with code_intel, apply the minimal fix, and verify visually via browser/device screenshot.',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// 3. One-Click "Distill Thread" -> Skill, Bot Automation, or Local Eval
// ---------------------------------------------------------------------------

export const distillThreadRequestSchema = strictStruct({
  taskId: id,
  target: Schema.Literals(['skill', 'automation', 'eval']),
  name: Schema.optional(shortText),
  verifyCommand: Schema.optional(maxValue(Schema.String, 1000)),
  baseCommit: Schema.optional(shortText),
})
export type DistillThreadRequest = Schema.Schema.Type<typeof distillThreadRequestSchema>

export interface LocalEvalCase {
  id: string
  name: string
  repositoryId: string
  sourceTaskId: string
  baseCommit: string
  prompt: string
  verifyCommand: string
  expectedFiles: string[]
  createdAt: string
  lastRun?: {
    ok: boolean
    durationMs: number
    summary: string
    ranAt: string
  }
}

export function distillThreadToSkillMarkdown(input: {
  title: string
  name?: string
  changedFiles: readonly string[]
  userPrompts: readonly string[]
  assistantSummary?: string
}): { slug: string; filename: string; markdown: string } {
  const title = input.name?.trim() || input.title || 'distilled-playbook'
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'distilled-playbook'
  const markdown = [
    '---',
    `name: ${slug}`,
    `description: Reusable workflow distilled from thread "${input.title.replace(/"/g, "'")}".`,
    '---',
    '',
    `# ${title}`,
    '',
    '## Trigger / Goal',
    ...(input.userPrompts
      .slice(0, 3)
      .map((p) => `- ${p.replace(/\s+/g, ' ').trim().slice(0, 220)}`) || [`- ${input.title}`]),
    '',
    '## Key Files',
    ...(input.changedFiles.length
      ? input.changedFiles.slice(0, 20).map((f) => `- \`${f}\``)
      : ['- (No files modified)']),
    '',
    '## Verified Approach',
    input.assistantSummary?.trim().slice(0, 1200) ||
      'Follow the repository conventions, inspect with `code_intel`, and confirm with `verify_run`.',
    '',
  ].join('\n')
  return { slug, filename: `${slug}/SKILL.md`, markdown }
}

export function distillThreadToAutomationBlueprint(input: {
  taskId: string
  title: string
  name?: string
  repositoryId: string
  userPrompts: readonly string[]
  subthreadTitles: readonly string[]
}) {
  const name = input.name?.trim() || `${input.title} Automation`
  const primaryPrompt = input.userPrompts[0]?.trim() || input.title
  return {
    name,
    repositoryId: input.repositoryId,
    sourceTaskId: input.taskId,
    trigger: { kind: 'manual' as const },
    steps: [
      { id: 'step-1', title: 'Primary task', prompt: primaryPrompt.slice(0, 2000) },
      ...input.subthreadTitles.slice(0, 6).map((sub, i) => ({
        id: `step-${i + 2}`,
        title: sub,
        prompt: `Complete subthread work: ${sub}`,
        waitFor: ['step-1'],
      })),
    ],
  }
}

// ---------------------------------------------------------------------------
// 4. Multi-Computer Compute Offload
// ---------------------------------------------------------------------------

export const computeOffloadRuleSchema = mutableStruct({
  id: id,
  repositoryId: Schema.optional(id),
  matchKind: Schema.Literals([
    'ios-device',
    'android-device',
    'verify-run',
    'docker-build',
    'custom',
  ]),
  targetRuntimeId: id,
  targetLabel: shortText,
  commandPattern: Schema.optional(shortText),
  enabled: Schema.Boolean,
})
export type ComputeOffloadRule = Schema.Schema.Type<typeof computeOffloadRuleSchema>

export function selectComputeOffloadTarget(
  rules: readonly ComputeOffloadRule[],
  query: {
    repositoryId?: string
    kind: ComputeOffloadRule['matchKind']
    command?: string
  },
): ComputeOffloadRule | null {
  const active = rules.filter((rule) => rule.enabled && rule.matchKind === query.kind)
  const repoScoped = active.filter(
    (rule) => !rule.repositoryId || rule.repositoryId === query.repositoryId,
  )
  // Prefer repository-specific rules over global ones
  const sorted = [...repoScoped].sort(
    (a, b) => Number(Boolean(b.repositoryId)) - Number(Boolean(a.repositoryId)),
  )
  for (const rule of sorted) {
    if (!rule.commandPattern) return rule
    if (query.command && new RegExp(rule.commandPattern, 'i').test(query.command)) return rule
  }
  return null
}

// ---------------------------------------------------------------------------
// 5. "Walk-and-Ship" Mobile Triage Deck + Voice Command Parser
// ---------------------------------------------------------------------------

export interface TriageDeckItem {
  id: string
  kind:
    | 'approval'
    | 'pr-comment'
    | 'model-race'
    | 'bot-suggestion'
    | 'review-finding'
    | 'stale-draft'
  taskId: string
  title: string
  summary: string
  severity: 'high' | 'medium' | 'low'
  actions: Array<'approve' | 'reject' | 'defer' | 'open'>
  meta?: Record<string, unknown>
}

export type TriageSnoozePreset = '15m' | '1h' | '4h' | 'tomorrow'

/** Resolves a human-friendly snooze preset into an ISO timestamp in UTC. */
export function resolveSnoozePreset(preset: TriageSnoozePreset, nowMs = Date.now()): string {
  if (preset === '15m') return new Date(nowMs + 15 * 60_000).toISOString()
  if (preset === '1h') return new Date(nowMs + 60 * 60_000).toISOString()
  if (preset === '4h') return new Date(nowMs + 4 * 60 * 60_000).toISOString()
  const next = new Date(nowMs)
  next.setDate(next.getDate() + 1)
  next.setHours(9, 0, 0, 0)
  return next.toISOString()
}

export interface ThreadResumeRecap {
  taskId: string
  title: string
  status: string
  projectName?: string
  branch?: string
  lastUserPrompt?: string
  changedFilesCount: number
  checkpointSummary?: string
  hasUnsentDraft: boolean
  draftPreview?: string
  pendingApprovalCount: number
  snoozedUntil?: string
  nextStep: string
}

export interface ParsedVoiceTriageIntent {
  action: 'approve' | 'reject' | 'defer' | 'follow-up' | 'wait-ci' | 'unknown'
  hunkIndexes?: number[]
  followUpPrompt?: string
  waitForCi?: boolean
  rawTranscript: string
}

export function parseVoiceTriageCommand(transcript: string): ParsedVoiceTriageIntent {
  const clean = transcript.trim()
  const lower = clean.toLowerCase()
  const hunkIndexes: number[] = []
  const hunkRegex = /hunk\s+#?(\d+)/gi
  let match: RegExpExecArray | null
  while ((match = hunkRegex.exec(clean)) !== null) {
    const idx = Number(match[1])
    if (Number.isInteger(idx) && idx > 0) hunkIndexes.push(idx - 1)
  }
  const waitForCi = /\b(wait for ci|watch ci|wait for checks)\b/i.test(clean)
  const askMatch =
    /\b(?:ask|tell|have)\s+(?:the\s+agent|codex|claude|opencode|it)\s+to\s+(.+)$/i.exec(clean)
  if (askMatch) {
    return {
      action: 'follow-up',
      ...(hunkIndexes.length ? { hunkIndexes } : {}),
      followUpPrompt: askMatch[1]!.trim(),
      ...(waitForCi ? { waitForCi } : {}),
      rawTranscript: clean,
    }
  }
  if (/\b(approve|accept|ship|merge|allow|yes)\b/.test(lower)) {
    return {
      action: 'approve',
      ...(hunkIndexes.length ? { hunkIndexes } : {}),
      ...(waitForCi ? { waitForCi } : {}),
      rawTranscript: clean,
    }
  }
  if (/\b(reject|deny|drop|discard|cancel|no)\b/.test(lower)) {
    return {
      action: 'reject',
      ...(hunkIndexes.length ? { hunkIndexes } : {}),
      rawTranscript: clean,
    }
  }
  if (/\b(snooze|later|defer|skip)\b/.test(lower)) {
    return { action: 'defer', rawTranscript: clean }
  }
  if (waitForCi) {
    return { action: 'wait-ci', waitForCi: true, rawTranscript: clean }
  }
  return { action: 'unknown', rawTranscript: clean }
}

// ---------------------------------------------------------------------------
// 6. Parallel Worktree Traffic Control & Auto-Merge Train
// ---------------------------------------------------------------------------

export interface TrafficControlCollision {
  path: string
  otherTaskId: string
  otherTaskTitle: string
  severity: 'conflict-risk' | 'adjacent'
}

export interface MergeTrainStep {
  order: number
  taskId: string
  title: string
  files: string[]
  status: 'pending' | 'applied' | 'verified' | 'failed' | 'rolled-back'
  checkpointRef?: string
  error?: string
}

export interface MergeTrainRecord {
  id: string
  parentTaskId: string
  verifyCommand?: string
  status: 'completed' | 'failed' | 'rolled-back'
  steps: MergeTrainStep[]
  createdAt: string
}

export function detectTrafficControlCollisions(
  taskId: string,
  allTasks: readonly {
    id: string
    title: string
    repositoryId: string
    archived?: boolean
    status: string
    files: readonly { path: string }[]
  }[],
): TrafficControlCollision[] {
  const current = allTasks.find((t) => t.id === taskId)
  if (!current || !current.files.length) return []
  const myFiles = new Set(current.files.map((f) => f.path))
  const collisions: TrafficControlCollision[] = []
  for (const other of allTasks) {
    if (
      other.id === current.id ||
      other.archived ||
      other.repositoryId !== current.repositoryId ||
      other.status === 'done' ||
      other.status === 'cancelled'
    ) {
      continue
    }
    for (const file of other.files) {
      if (myFiles.has(file.path)) {
        collisions.push({
          path: file.path,
          otherTaskId: other.id,
          otherTaskTitle: other.title || other.id,
          severity: other.status === 'running' ? 'conflict-risk' : 'adjacent',
        })
      }
    }
  }
  return collisions
}

// ---------------------------------------------------------------------------
// Unified Compact MCP Tool Schema (`studio_leapfrog` — deferred via `code`)
// ---------------------------------------------------------------------------

export const studioLeapfrogToolInputSchema = strictStruct({
  action: Schema.Literals([
    'switch_harness',
    'revert_harness',
    'visual_fix',
    'distill_thread',
    'run_eval',
    'list_evals',
    'offload_rules',
    'triage_deck',
    'triage_act',
    'park_thought',
    'resume_recap',
    'voice_triage',
    'traffic_control',
    'merge_train',
    'rollback_train',
  ]),
  taskId: Schema.optional(id),
  targetAgentId: Schema.optional(id),
  targetProvider: Schema.optional(shortText),
  targetModel: Schema.optional(shortText),
  reason: Schema.optional(shortText),
  switchId: Schema.optional(id),
  source: Schema.optional(Schema.Literals(['device', 'browser'])),
  note: Schema.optional(maxValue(Schema.String, 2000)),
  x: Schema.optional(Schema.Number),
  y: Schema.optional(Schema.Number),
  selector: Schema.optional(shortText),
  accessibilityLabel: Schema.optional(shortText),
  distillTarget: Schema.optional(Schema.Literals(['skill', 'automation', 'eval'])),
  name: Schema.optional(shortText),
  verifyCommand: Schema.optional(maxValue(Schema.String, 1000)),
  evalId: Schema.optional(id),
  transcript: Schema.optional(maxValue(Schema.String, 2000)),
  subthreadIds: Schema.optional(mutableArray(id).pipe(Schema.check(Schema.isMaxLength(20)))),
  trainId: Schema.optional(id),
  triageAction: Schema.optional(
    Schema.Literals(['settle', 'unsettle', 'snooze', 'unsnooze', 'start_agent']),
  ),
  snoozePreset: Schema.optional(Schema.Literals(['15m', '1h', '4h', 'tomorrow'])),
  snoozeUntil: Schema.optional(shortText),
  prompt: Schema.optional(maxValue(Schema.String, 8000)),
  repositoryId: Schema.optional(id),
  autoStart: Schema.optional(Schema.Boolean),
  limit: Schema.optional(Schema.Number),
  includeSnoozed: Schema.optional(Schema.Boolean),
})
export type StudioLeapfrogToolInput = Schema.Schema.Type<typeof studioLeapfrogToolInputSchema>
