import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, strictStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const relPath = maxValue(minValue(Schema.String, 1), 2000)
const shortText = maxValue(minValue(Schema.String, 1), 500)
const posInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
)
const nonNegInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)

export const codeIntelToolInputSchema = strictStruct({
  action: Schema.Literals([
    'outline',
    'read_symbol',
    'references',
    'definition',
    'hover',
    'diagnostics',
    'pattern',
    'servers',
  ]),
  path: Schema.optional(relPath),
  paths: Schema.optional(mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(40)))),
  symbol: Schema.optional(shortText),
  pattern: Schema.optional(shortText),
  lang: Schema.optional(maxValue(minValue(Schema.String, 1), 40)),
  line: Schema.optional(posInt),
  column: Schema.optional(posInt),
  depth: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 4 })),
    ),
  ),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
    ),
  ),
  checkoutId: Schema.optional(id),
})
export type CodeIntelToolInput = Schema.Schema.Type<typeof codeIntelToolInputSchema>

export const verifyRunToolInputSchema = strictStruct({
  kind: Schema.Literals([
    'test',
    'typecheck',
    'lint',
    'build',
    'custom',
    'bisect',
    'rerun_failed',
    'compare',
    'claims_verify',
    'run_eval',
    'list_evals',
  ]),
  command: Schema.optional(maxValue(minValue(Schema.String, 1), 2000)),
  paths: Schema.optional(mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(40)))),
  filter: Schema.optional(shortText),
  timeoutMs: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1000, maximum: 180000 })),
    ),
  ),
  maxFailures: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    ),
  ),
  checkoutId: Schema.optional(id),
  goodRef: Schema.optional(shortText),
  badRef: Schema.optional(shortText),
  experimentId: Schema.optional(id),
  baselineId: Schema.optional(id),
  claims: Schema.optional(mutableArray(shortText).pipe(Schema.check(Schema.isMaxLength(20)))),
  evalId: Schema.optional(id),
  runtimeId: Schema.optional(id),
})
export type VerifyRunToolInput = Schema.Schema.Type<typeof verifyRunToolInputSchema>

export const gitContextToolInputSchema = strictStruct({
  action: Schema.Literals([
    'summary',
    'diff_stat',
    'diff_file',
    'list_hunks',
    'stage_hunk',
    'unstage_hunk',
    'discard_hunk',
    'stage_paths',
    'unstage_paths',
    'prepare_commit',
    'commit',
    'prepare_push',
    'push',
    'log_compact',
    'blame_range',
    'compare_worktrees',
    'cherry_pick_files',
  ]),
  path: Schema.optional(relPath),
  paths: Schema.optional(mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(50)))),
  hunkIndex: Schema.optional(nonNegInt),
  hunkOffset: Schema.optional(nonNegInt),
  base: Schema.optional(shortText),
  startLine: Schema.optional(posInt),
  endLine: Schema.optional(posInt),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
  otherTaskId: Schema.optional(id),
  sourceTaskId: Schema.optional(id),
  checkoutId: Schema.optional(id),
  message: Schema.optional(maxValue(minValue(Schema.String, 1), 4000)),
  expectedHead: Schema.optional(shortText),
  branch: Schema.optional(shortText),
  remote: Schema.optional(shortText),
  setUpstream: Schema.optional(Schema.Boolean),
  proposalId: Schema.optional(id),
  allowUnrelatedStaged: Schema.optional(Schema.Boolean),
})
export type GitContextToolInput = Schema.Schema.Type<typeof gitContextToolInputSchema>

export const terminalQueryToolInputSchema = strictStruct({
  action: Schema.Literals(['blocks', 'search', 'delta']),
  terminalId: id,
  pattern: Schema.optional(shortText),
  last: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
  contextLines: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
    ),
  ),
  maxMatches: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    ),
  ),
  sinceOffset: Schema.optional(nonNegInt),
})
export type TerminalQueryToolInput = Schema.Schema.Type<typeof terminalQueryToolInputSchema>

export const contextControlToolInputSchema = strictStruct({
  action: Schema.Literals([
    'inspect',
    'check_fit',
    'selective_compact',
    'restore',
    'overflow_recover',
    'distill_thread',
    'resume_recap',
  ]),
  contextLimit: Schema.optional(posInt),
  tpmLimit: Schema.optional(posInt),
  direction: Schema.optional(Schema.Literals(['up_to_here', 'from_here'])),
  anchorMessageId: Schema.optional(id),
  compactionId: Schema.optional(id),
  keepRecentMessages: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 2, maximum: 20 })),
    ),
  ),
  summaryText: Schema.optional(maxValue(Schema.String, 8000)),
  target: Schema.optional(Schema.Literals(['skill', 'automation', 'eval'])),
})
export type ContextControlToolInput = Schema.Schema.Type<typeof contextControlToolInputSchema>

export const forgeWorkToolInputSchema = strictStruct({
  action: Schema.Literals([
    'pr_summary',
    'pr_comments',
    'pr_diff_since',
    'compare_revisions',
    'issue_read',
    'issue_search',
    'link_issue',
    'prepare_pr',
    'create_pr',
    'update_pr',
    'prepare_comment_reply',
    'comment_reply',
    'prepare_artifact',
    'publish_artifact',
    'merge_train',
    'rollback_train',
  ]),
  number: Schema.optional(posInt),
  unresolvedOnly: Schema.optional(Schema.Boolean),
  baseRevision: Schema.optional(shortText),
  headRevision: Schema.optional(shortText),
  provider: Schema.optional(
    Schema.Literals(['github', 'gitlab', 'azure', 'bitbucket', 'jira', 'linear']),
  ),
  issueId: Schema.optional(id),
  query: Schema.optional(shortText),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
  offset: Schema.optional(nonNegInt),
  title: Schema.optional(shortText),
  body: Schema.optional(maxValue(Schema.String, 16000)),
  base: Schema.optional(shortText),
  head: Schema.optional(shortText),
  draft: Schema.optional(Schema.Boolean),
  expectedHead: Schema.optional(shortText),
  commentId: Schema.optional(id),
  resolveThread: Schema.optional(Schema.Boolean),
  proposalId: Schema.optional(id),
  artifactPath: Schema.optional(relPath),
  artifactLabel: Schema.optional(shortText),
  prNumbers: Schema.optional(mutableArray(posInt).pipe(Schema.check(Schema.isMaxLength(20)))),
  trainId: Schema.optional(id),
  subthreadIds: Schema.optional(mutableArray(id).pipe(Schema.check(Schema.isMaxLength(20)))),
  verifyCommand: Schema.optional(shortText),
})
export type ForgeWorkToolInput = Schema.Schema.Type<typeof forgeWorkToolInputSchema>

export const codeReviewToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list_findings',
    'resolve_finding',
    'organize_guide',
    'attribution',
    'start',
    'save_draft',
    'add_finding',
    'request_fix',
    'prepare_publish',
    'publish',
    'stop',
  ]),
  reviewId: Schema.optional(id),
  findingId: Schema.optional(id),
  status: Schema.optional(Schema.Literals(['open', 'resolved', 'dismissed'])),
  note: Schema.optional(maxValue(Schema.String, 2000)),
  unresolvedOnly: Schema.optional(Schema.Boolean),
  scope: Schema.optional(Schema.Literals(['working', 'branch', 'pull'])),
  pullNumber: Schema.optional(posInt),
  filePath: Schema.optional(relPath),
  line: Schema.optional(posInt),
  severity: Schema.optional(Schema.Literals(['info', 'warning', 'error'])),
  title: Schema.optional(shortText),
  expectedHead: Schema.optional(shortText),
  proposalId: Schema.optional(id),
  event: Schema.optional(Schema.Literals(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'])),
})
export type CodeReviewToolInput = Schema.Schema.Type<typeof codeReviewToolInputSchema>

export const docExtractToolInputSchema = strictStruct({
  action: Schema.Literals([
    'spreadsheet_sheets',
    'spreadsheet_slice',
    'pdf_info',
    'pdf_pages',
    'rtf_text',
  ]),
  path: relPath,
  sheet: Schema.optional(shortText),
  startRow: Schema.optional(nonNegInt),
  maxRows: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
    ),
  ),
  columns: Schema.optional(mutableArray(shortText).pipe(Schema.check(Schema.isMaxLength(40)))),
  startPage: Schema.optional(posInt),
  endPage: Schema.optional(posInt),
  checkoutId: Schema.optional(id),
})
export type DocExtractToolInput = Schema.Schema.Type<typeof docExtractToolInputSchema>

export const devServersToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'wait_ready', 'logs_tail', 'stop']),
  port: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
    ),
  ),
  path: Schema.optional(shortText),
  pid: Schema.optional(posInt),
  terminalId: Schema.optional(id),
  lines: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
    ),
  ),
  timeoutMs: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 500, maximum: 60000 })),
    ),
  ),
})
export type DevServersToolInput = Schema.Schema.Type<typeof devServersToolInputSchema>

export const worktreeOpsToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list_worktrees',
    'compare',
    'cherry_pick_files',
    'spawn_shared',
    'sweep_locks',
  ]),
  otherTaskId: Schema.optional(id),
  sourceTaskId: Schema.optional(id),
  paths: Schema.optional(mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(50)))),
  title: Schema.optional(shortText),
  prompt: Schema.optional(maxValue(minValue(Schema.String, 1), 16000)),
  agentId: Schema.optional(id),
})
export type WorktreeOpsToolInput = Schema.Schema.Type<typeof worktreeOpsToolInputSchema>

export const usageTelemetryToolInputSchema = strictStruct({
  action: Schema.Literals(['thread_spend', 'quota_pools', 'model_scorecard']),
  taskId: Schema.optional(id),
})
export type UsageTelemetryToolInput = Schema.Schema.Type<typeof usageTelemetryToolInputSchema>

export const semanticSearchToolInputSchema = strictStruct({
  query: maxValue(minValue(Schema.String, 1), 500),
  scope: Schema.optional(Schema.Literals(['all', 'code', 'threads', 'memory', 'diffs'])),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
    ),
  ),
  glob: Schema.optional(shortText),
  checkoutId: Schema.optional(id),
})
export type SemanticSearchToolInput = Schema.Schema.Type<typeof semanticSearchToolInputSchema>

export const guardrailsBenchToolInputSchema = strictStruct({
  action: Schema.Literals(['check_guardrails', 'benchmark_worktrees', 'shadow_ci_eligibility']),
  benchmarkCommand: Schema.optional(maxValue(minValue(Schema.String, 1), 2000)),
  taskIds: Schema.optional(mutableArray(id).pipe(Schema.check(Schema.isMaxLength(6)))),
  timeoutMs: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1000, maximum: 120000 })),
    ),
  ),
})
export type GuardrailsBenchToolInput = Schema.Schema.Type<typeof guardrailsBenchToolInputSchema>

export const workspaceIntelToolInputSchema = strictStruct({
  action: Schema.Literals([
    'file_collisions',
    'blast_radius',
    'daily_digest',
    'session_brief',
    'linked_pr_plan',
    'propose_project_rule',
    'env_doctor',
    'visual_diff',
  ]),
  windowHours: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
    ),
  ),
  file: Schema.optional(Schema.Literals(['AGENTS.md', 'CLAUDE.md'])),
  rule: Schema.optional(maxValue(minValue(Schema.String, 4), 1000)),
  rationale: Schema.optional(maxValue(minValue(Schema.String, 4), 1000)),
  beforePath: Schema.optional(relPath),
  afterPath: Schema.optional(relPath),
})
export type WorkspaceIntelToolInput = Schema.Schema.Type<typeof workspaceIntelToolInputSchema>
