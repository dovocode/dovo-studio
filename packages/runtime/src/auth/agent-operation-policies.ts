import { domainTools } from '../agent-tools/domain-tools.js'
import type { RuntimeSnapshot } from '@dovo/protocol'
import type { RunPolicy } from './run-credentials.js'
import { AGENT_BRIEF_READ_ACTIONS, effectivePermissionPolicy } from '@dovo/protocol'
import { agentDashboardAction, agentDashboardReadActions } from '../dashboards/agent-command.js'

export type AgentDenialReason =
  | 'OUTSIDE_SCOPE'
  | 'READ_ONLY'
  | 'COMMAND_ACCESS_REQUIRED'
  | 'FEATURE_DISABLED'
  | 'BOT_ONLY'
  | 'OUTSIDE_THREAD'
  | 'APPROVAL_REQUIRED'
  | 'STALE_REVISION'
  | 'UNSUPPORTED_RUNTIME'
  | 'RESOURCE_BUSY'

export type AgentOperationAccess = 'read' | 'write' | 'command' | 'external' | 'mixed'
export type AgentOperationScope = 'task' | 'checkout' | 'project' | 'runtime'
export type AgentOperationApproval = 'none' | 'policy' | 'human'

export type AgentOperationPolicy = {
  endpoint: string
  tool: string
  access: AgentOperationAccess
  scope: AgentOperationScope
  approval: AgentOperationApproval
  /** For mixed endpoints, command.action values permitted in read-only runs. */
  readOnlyActions?: readonly string[]
  /** Command.action values (or '*' for any) requiring unrestricted command access. */
  commandActions?: readonly string[]
  /** Requires a Bot coordinator run (memoryScopes includes 'bot'). */
  requiresBot?: boolean
  /** Requires botSuggestEnabled or Bot scope. */
  requiresBotSuggest?: boolean
  /** Snapshot capability flag gating this operation on paired runtimes. */
  capabilityFlag?: string
}

export type PolicyEvaluationResult =
  | { allowed: true }
  | { allowed: false; reason: AgentDenialReason; message: string; recovery?: string }

/**
 * Single authoritative registry for every `/api/agent/*` HTTP endpoint callable with a
 * `dovo_run_` credential. Both `run-authorization.ts` and capability discovery derive
 * from this list so catalog registration and runtime authorization cannot drift apart.
 */
export const AGENT_ENDPOINT_POLICIES: readonly AgentOperationPolicy[] = [
  ...domainTools.map(
    ({ endpoint, tool, capabilityFlag, readOnlyActions }): AgentOperationPolicy => ({
      endpoint,
      tool,
      capabilityFlag,
      readOnlyActions,
      access: 'mixed',
      scope: 'task',
      approval: 'policy',
      ...(tool === 'proof_ledger' ? { commandActions: ['sign'] } : {}),
    }),
  ),
  {
    endpoint: '/api/agent/question',
    tool: 'ask_question',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  { endpoint: '/api/agent/a2ui', tool: 'a2ui', access: 'read', scope: 'task', approval: 'none' },
  {
    endpoint: '/api/agent/mcp-events',
    tool: 'mcp_events',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/code-tools',
    tool: 'code',
    access: 'mixed',
    scope: 'task',
    approval: 'policy',
    readOnlyActions: [
      'harness:__check',
      'harness:__catalog',
      'harness:read_tool_result',
      'harness:read_file',
      'harness:read_files',
      'harness:list_files',
      'harness:search',
      'mcp:__servers',
      'mcp:__catalog',
      'mcp:call',
    ],
  },
  {
    endpoint: '/api/agent/vision',
    tool: 'vision',
    access: 'read',
    scope: 'checkout',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/help',
    tool: 'dovo_help',
    access: 'read',
    scope: 'runtime',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/conversation',
    tool: 'conversation_read',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/pipeline',
    tool: 'pipeline_ci',
    access: 'read',
    scope: 'project',
    approval: 'none',
  },
  { endpoint: '/api/agent/todos', tool: 'todos', access: 'read', scope: 'task', approval: 'none' },
  {
    endpoint: '/api/agent/workflow',
    tool: 'workflow',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/dashboards',
    tool: 'dashboards',
    access: 'mixed',
    scope: 'runtime',
    approval: 'none',
    readOnlyActions: agentDashboardReadActions,
  },
  {
    endpoint: '/api/agent/briefs',
    tool: 'brief',
    access: 'mixed',
    scope: 'project',
    approval: 'none',
    readOnlyActions: AGENT_BRIEF_READ_ACTIONS,
    capabilityFlag: 'briefsSupported',
  },
  {
    endpoint: '/api/agent/studio-extensions',
    tool: 'studio_extensions',
    access: 'mixed',
    scope: 'runtime',
    approval: 'policy',
    readOnlyActions: [
      'list',
      'catalog',
      'read',
      'validate',
      'read-data',
      'marketplace:list',
      'marketplace:read',
      'marketplace:sources',
      'plugins:help',
      'plugins:list',
      'plugins:catalog',
      'plugins:preview',
    ],
  },
  {
    endpoint: '/api/agent/secure-input',
    tool: 'secure_input',
    access: 'command',
    scope: 'task',
    approval: 'human',
    commandActions: ['*'],
  },
  {
    endpoint: '/api/agent/skill',
    tool: 'skill_read',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/skill-proposal',
    tool: 'propose_skill',
    access: 'write',
    scope: 'task',
    approval: 'human',
    requiresBot: true,
  },
  {
    endpoint: '/api/agent/bot-wakeup',
    tool: 'bot_wakeup',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    requiresBot: true,
    readOnlyActions: ['list'],
  },
  {
    endpoint: '/api/agent/bot-mcp',
    tool: 'bot_mcp',
    access: 'mixed',
    scope: 'task',
    approval: 'policy',
    requiresBot: true,
    readOnlyActions: ['list'],
  },
  {
    endpoint: '/api/agent/bot-item',
    tool: 'bot_item',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    requiresBot: true,
    readOnlyActions: ['list', 'show'],
  },
  {
    endpoint: '/api/agent/bot-suggest',
    tool: 'bot_suggest',
    access: 'read',
    scope: 'task',
    approval: 'none',
    requiresBotSuggest: true,
  },
  {
    endpoint: '/api/agent/director',
    tool: 'director',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/task-checkpoint',
    tool: 'task_checkpoint',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/model-race',
    tool: 'model_race',
    access: 'mixed',
    scope: 'project',
    approval: 'none',
    readOnlyActions: ['status'],
  },
  {
    endpoint: '/api/agent/thread-wait-barrier',
    tool: 'thread_wait_barrier',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['list', 'get'],
  },
  {
    endpoint: '/api/agent/thread-grouping',
    tool: 'thread_grouping',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['list_tree'],
  },
  {
    endpoint: '/api/agent/settle-thread',
    tool: 'settle_thread',
    access: 'write',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/overview-sections',
    tool: 'overview_sections',
    access: 'mixed',
    scope: 'runtime',
    approval: 'none',
    readOnlyActions: ['list'],
    capabilityFlag: 'sharedOverviewSectionsSupported',
  },
  {
    endpoint: '/api/agent/widgets',
    tool: 'agent_widgets',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['list'],
  },
  {
    endpoint: '/api/agent/mdx-signals',
    tool: 'mdx_signals',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['list', 'get', 'read_events'],
  },
  {
    endpoint: '/api/agent/pr-stack-merge',
    tool: 'pr_stack_merge',
    access: 'external',
    scope: 'checkout',
    approval: 'human',
  },
  {
    endpoint: '/api/agent/diff-hunks',
    tool: 'diff_hunks',
    access: 'mixed',
    scope: 'checkout',
    approval: 'none',
    readOnlyActions: ['list'],
  },
  {
    endpoint: '/api/agent/second-model-review',
    tool: 'second_model_review',
    access: 'mixed',
    scope: 'checkout',
    approval: 'none',
    readOnlyActions: ['read'],
  },
  {
    endpoint: '/api/agent/recall-context',
    tool: 'recall_context',
    access: 'read',
    scope: 'project',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/checkpoint-rewind',
    tool: 'checkpoint_rewind',
    access: 'mixed',
    scope: 'checkout',
    approval: 'none',
    readOnlyActions: ['list'],
  },
  {
    endpoint: '/api/agent/live-preview',
    tool: 'live_preview',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/check-file-collisions',
    tool: 'check_file_collisions',
    access: 'read',
    scope: 'project',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/analyze-blast-radius',
    tool: 'analyze_blast_radius',
    access: 'read',
    scope: 'checkout',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/daily-digest',
    tool: 'daily_digest',
    access: 'read',
    scope: 'runtime',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/export-session-brief',
    tool: 'export_session_brief',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/linked-pr-plan',
    tool: 'linked_pr_plan',
    access: 'read',
    scope: 'project',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/propose-project-rule',
    tool: 'propose_project_rule',
    access: 'read',
    scope: 'project',
    approval: 'human',
  },
  {
    endpoint: '/api/agent/env-doctor',
    tool: 'env_doctor',
    access: 'read',
    scope: 'checkout',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/visual-diff',
    tool: 'visual_diff',
    access: 'read',
    scope: 'checkout',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/thread-prepare',
    tool: 'thread_prepare',
    access: 'read',
    scope: 'task',
    approval: 'human',
  },
  {
    endpoint: '/api/agent/code-intel',
    tool: 'code_intel',
    access: 'read',
    scope: 'checkout',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/verify-run',
    tool: 'verify_run',
    access: 'mixed',
    scope: 'checkout',
    approval: 'policy',
    readOnlyActions: ['claims_verify', 'compare', 'list_evals'],
    commandActions: [
      'test',
      'typecheck',
      'lint',
      'build',
      'custom',
      'bisect',
      'rerun_failed',
      'run_eval',
    ],
  },
  {
    endpoint: '/api/agent/git-context',
    tool: 'git_context',
    access: 'mixed',
    scope: 'checkout',
    approval: 'policy',
    readOnlyActions: [
      'summary',
      'diff_stat',
      'diff_file',
      'list_hunks',
      'log_compact',
      'blame_range',
      'compare_worktrees',
      'prepare_commit',
      'prepare_push',
    ],
  },
  {
    endpoint: '/api/agent/terminal-query',
    tool: 'terminal_query',
    access: 'read',
    scope: 'task',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/context-control',
    tool: 'context_control',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['inspect', 'check_fit', 'distill_thread', 'resume_recap'],
  },
  {
    endpoint: '/api/agent/forge-work',
    tool: 'forge_work',
    access: 'mixed',
    scope: 'project',
    approval: 'policy',
    readOnlyActions: [
      'pr_summary',
      'pr_comments',
      'pr_diff_since',
      'compare_revisions',
      'issue_read',
      'issue_search',
      'prepare_pr',
      'prepare_comment_reply',
      'prepare_artifact',
    ],
  },
  {
    endpoint: '/api/agent/code-review',
    tool: 'code_review',
    access: 'mixed',
    scope: 'checkout',
    approval: 'policy',
    readOnlyActions: ['list_findings', 'organize_guide', 'attribution', 'prepare_publish'],
  },
  {
    endpoint: '/api/agent/doc-extract',
    tool: 'doc_extract',
    access: 'read',
    scope: 'checkout',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/dev-servers',
    tool: 'dev_servers',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['list', 'wait_ready', 'logs_tail'],
  },
  {
    endpoint: '/api/agent/worktree-ops',
    tool: 'worktree_ops',
    access: 'mixed',
    scope: 'project',
    approval: 'none',
    readOnlyActions: ['list_worktrees', 'compare'],
  },
  {
    endpoint: '/api/agent/usage-telemetry',
    tool: 'usage_telemetry',
    access: 'read',
    scope: 'runtime',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/semantic-search',
    tool: 'semantic_search',
    access: 'read',
    scope: 'project',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/guardrails-bench',
    tool: 'guardrails_bench',
    access: 'mixed',
    scope: 'checkout',
    approval: 'policy',
    readOnlyActions: ['check_guardrails', 'shadow_ci_eligibility'],
    commandActions: ['benchmark_worktrees'],
  },
  {
    endpoint: '/api/agent/workspace-intel',
    tool: 'workspace_intel',
    access: 'read',
    scope: 'project',
    approval: 'none',
  },
  {
    endpoint: '/api/agent/studio-leapfrog',
    tool: 'studio_leapfrog',
    access: 'mixed',
    scope: 'task',
    approval: 'policy',
    readOnlyActions: [
      'visual_fix',
      'distill_thread',
      'list_evals',
      'offload_rules',
      'triage_deck',
      'triage_act',
      'park_thought',
      'resume_recap',
      'voice_triage',
      'traffic_control',
    ],
    commandActions: ['run_eval'],
  },
  {
    endpoint: '/api/agent/bot-intelligence',
    tool: 'bot_intelligence',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: [
      'signal_gate',
      'scorecard',
      'autonomy_list',
      'world_state_list',
      'room_blackboard_get',
      'simulate_24h',
      'rollup_quiet_runs',
    ],
  },
  // Phase 3-5 durable primitives and workflow closers (all gated by capability flags + policies)
  {
    endpoint: '/api/agent/operation',
    tool: 'operation',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['read', 'list', 'wait', 'evidence'],
    capabilityFlag: 'agentOperationsSupported',
  },
  {
    endpoint: '/api/agent/workspace-bundle',
    tool: 'workspace_bundle',
    access: 'mixed',
    scope: 'project',
    approval: 'policy',
    readOnlyActions: ['inspect', 'status'],
    capabilityFlag: 'agentWorkspaceBundlesSupported',
  },
  {
    endpoint: '/api/agent/watch',
    tool: 'watch',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    readOnlyActions: ['list', 'read', 'wait'],
    capabilityFlag: 'agentEventConditionsSupported',
  },
  {
    endpoint: '/api/agent/ui-flow',
    tool: 'ui_flow',
    access: 'mixed',
    scope: 'task',
    approval: 'policy',
    readOnlyActions: ['list', 'read', 'compare', 'export'],
    capabilityFlag: 'agentUiFlowsSupported',
  },
  {
    endpoint: '/api/agent/room',
    tool: 'room',
    access: 'mixed',
    scope: 'runtime',
    approval: 'policy',
    readOnlyActions: ['list', 'read', 'read_state', 'wait'],
    capabilityFlag: 'agentRoomParticipationSupported',
  },
  {
    endpoint: '/api/agent/bot-ask',
    tool: 'bot_ask',
    access: 'mixed',
    scope: 'task',
    approval: 'none',
    requiresBot: true,
    readOnlyActions: ['list', 'read'],
    capabilityFlag: 'agentRoomParticipationSupported',
  },
  {
    endpoint: '/api/agent/desktop-cua',
    tool: 'desktop_cua',
    access: 'mixed',
    scope: 'runtime',
    approval: 'human',
    readOnlyActions: ['status', 'screenshot'],
    capabilityFlag: 'agentDesktopCuaSupported',
  },
  {
    endpoint: '/api/agent/prepare-proposal',
    tool: 'prepare_proposal',
    access: 'read',
    scope: 'runtime',
    approval: 'human',
    capabilityFlag: 'agentPrepareProposalsSupported',
  },
] as const

const NON_AGENT_RUN_ENDPOINTS = [
  '/api/studio/tools',
  '/api/linked-projects',
  '/api/subagents/spawn',
  '/api/subagents/list',
  '/api/subagents/send',
  '/api/subagents/answer',
  '/api/subagents/read',
  '/api/subagents/wait',
  '/api/subagents/cancel',
  '/api/subagents/detach',
  '/api/memory/agent/list',
  '/api/memory/agent/history',
  '/api/memory/agent/read',
  '/api/memory/agent/write',
  '/api/memory/agent/delete',
  '/api/artifacts/list',
  '/api/artifacts/read',
  '/api/artifacts/create',
  '/api/artifacts/update',
  '/api/artifacts/comments/list',
  '/api/artifacts/comments/create',
  '/api/artifacts/comments/reply',
  '/api/artifacts/comments/resolve',
  '/api/artifacts/comments/reopen',
  '/api/pipeline-watch',
  '/api/pull-request-watch',
  '/api/previews/browser/agent',
  '/api/previews/devices',
  '/api/previews/action',
  '/api/previews/simulator/open',
  '/api/previews/simulator/input',
  '/api/devices/reserve',
  '/api/devices/release',
  '/api/devices/reservations',
  '/api/device-hosts/install',
  '/api/device-hosts/deploy',
  '/api/device-hosts/forward',
  '/api/device-hosts/forwards',
  '/api/device-hosts/forward/stop',
  '/api/terminals/run',
  '/api/terminals/summary',
  '/api/terminals/send',
  '/api/terminals/screen',
  '/api/terminals/close',
  '/api/terminals/update',
  '/api/terminals/ticket',
] as const

export const AGENT_POLICY_BY_ENDPOINT = new Map<string, AgentOperationPolicy>(
  AGENT_ENDPOINT_POLICIES.map((policy) => [policy.endpoint, policy]),
)

export const AGENT_RUN_ALLOWED_PATHS = new Set<string>([
  ...AGENT_ENDPOINT_POLICIES.map((policy) => policy.endpoint),
  ...NON_AGENT_RUN_ENDPOINTS,
])

function extractCommandAction(path: string, command: unknown): string | undefined {
  if (path === '/api/agent/dashboards') return agentDashboardAction(command)
  if (!command || typeof command !== 'object' || Array.isArray(command)) return undefined
  const record = command as Record<string, unknown>
  if (path === '/api/agent/code-tools') {
    const source = typeof record.source === 'string' ? record.source : ''
    const name = typeof record.name === 'string' ? record.name : ''
    if (!source || !name) return undefined
    if (source === 'harness') return `harness:${name}`
    if (source === 'mcp') {
      return name === '__servers' || name === '__catalog' ? `mcp:${name}` : 'mcp:call'
    }
    return `${source}:${name}`
  }
  if (path === '/api/agent/studio-extensions') {
    const action = typeof record.action === 'string' ? record.action : ''
    if (!action) return undefined
    if (action === 'marketplace') {
      const sub =
        record.marketplace &&
        typeof record.marketplace === 'object' &&
        !Array.isArray(record.marketplace) &&
        typeof (record.marketplace as { action?: unknown }).action === 'string'
          ? (record.marketplace as { action: string }).action
          : ''
      return sub ? `marketplace:${sub}` : 'marketplace'
    }
    if (action === 'plugins') {
      if (record.plugins === undefined) return 'plugins:help'
      const sub =
        record.plugins &&
        typeof record.plugins === 'object' &&
        !Array.isArray(record.plugins) &&
        typeof (record.plugins as { action?: unknown }).action === 'string'
          ? (record.plugins as { action: string }).action
          : ''
      return sub ? `plugins:${sub}` : 'plugins'
    }
    return action
  }
  if (typeof record.action === 'string' && record.action) return record.action
  if (typeof record.kind === 'string' && record.kind) return record.kind
  return undefined
}

export function isUnrestrictedCommandGrant(
  grant: Pick<RunPolicy, 'readOnly' | 'sandboxMode' | 'coordinatorOnly'> &
    Partial<Pick<RunPolicy, 'permissions'>>,
): boolean {
  return (
    !grant.coordinatorOnly &&
    !grant.readOnly &&
    (!grant.permissions ||
      effectivePermissionPolicy(grant.permissions).sandboxMode === 'danger-full-access') &&
    (!grant.sandboxMode || grant.sandboxMode === 'danger-full-access')
  )
}

export function evaluateAgentEndpointPolicy(
  path: string,
  grant: RunPolicy,
  command: unknown,
): PolicyEvaluationResult {
  const policy = AGENT_POLICY_BY_ENDPOINT.get(path)
  if (!policy) {
    return {
      allowed: false,
      reason: 'OUTSIDE_SCOPE',
      message: 'Operation is outside this agent run’s scope',
    }
  }
  if (policy.requiresBot && !grant.memoryScopes.includes('bot')) {
    return {
      allowed: false,
      reason: 'BOT_ONLY',
      message: `${policy.tool} requires a Bot coordinator run`,
    }
  }
  if (
    policy.requiresBotSuggest &&
    !(grant.botSuggestEnabled || grant.memoryScopes.includes('bot'))
  ) {
    return {
      allowed: false,
      reason: 'FEATURE_DISABLED',
      message: `${policy.tool} requires proactive Bot suggestions to be enabled`,
    }
  }
  const action = extractCommandAction(path, command)
  const mergeTrainWithCommand =
    path === '/api/agent/studio-leapfrog' &&
    action === 'merge_train' &&
    Boolean(
      command &&
      typeof command === 'object' &&
      typeof (command as { verifyCommand?: unknown }).verifyCommand === 'string' &&
      (command as { verifyCommand: string }).verifyCommand.trim(),
    )
  if (policy.commandActions?.length || mergeTrainWithCommand) {
    const needsCommand =
      mergeTrainWithCommand ||
      Boolean(
        policy.commandActions?.includes('*') ||
        (action !== undefined && policy.commandActions?.includes(action)),
      )
    if (needsCommand && !isUnrestrictedCommandGrant(grant)) {
      return {
        allowed: false,
        reason: grant.readOnly ? 'READ_ONLY' : 'COMMAND_ACCESS_REQUIRED',
        message: `${policy.tool}${action ? `.${action}` : ''} requires unrestricted command access`,
        recovery:
          'Run in a writable thread with unrestricted command access, or use read-only actions.',
      }
    }
  }
  if (
    grant.readOnly ||
    (grant.coordinatorOnly &&
      ![
        'director',
        'brief',
        'mission_program',
        'pipeline_watch',
        'pull_request_watch',
        'todos',
        'ask_question',
      ].includes(policy.tool))
  ) {
    if (policy.access === 'write' || policy.access === 'command' || policy.access === 'external') {
      return {
        allowed: false,
        reason: 'READ_ONLY',
        message: `${policy.tool} cannot run in a read-only session`,
      }
    }
    if (policy.access === 'mixed') {
      if (!policy.readOnlyActions || !action || !policy.readOnlyActions.includes(action)) {
        return {
          allowed: false,
          reason: 'READ_ONLY',
          message: `${policy.tool}${action ? `.${action}` : ''} is not allowed in a read-only session`,
          ...(policy.readOnlyActions?.length
            ? { recovery: `Allowed read-only actions: ${policy.readOnlyActions.join(', ')}` }
            : {}),
        }
      }
    }
  }
  return { allowed: true }
}

export type EffectiveCapabilityEntry = {
  tool: string
  endpoint: string
  scope: AgentOperationScope
  approval: AgentOperationApproval
  access: 'allowed' | 'read_only_subset' | 'approval_required' | 'denied'
  reason?: AgentDenialReason
  allowedActions?: readonly string[]
  restrictedActions?: readonly string[]
  capabilityFlag?: string
}

export type AgentCapabilityFlag =
  | 'agentOperationsSupported'
  | 'agentOperationCapabilitiesSupported'
  | 'agentGitMutationsSupported'
  | 'agentForgeMutationsSupported'
  | 'agentReviewMutationsSupported'
  | 'agentThreadControlSupported'
  | 'agentWorkspaceBundlesSupported'
  | 'agentEventConditionsSupported'
  | 'agentUiFlowsSupported'
  | 'agentRoomParticipationSupported'
  | 'agentDesktopCuaSupported'
  | 'agentPrepareProposalsSupported'
  | 'agentExperimentsSupported'

/**
 * Checks whether a paired runtime snapshot advertises an agent capability flag,
 * returning an explicit older-runtime fallback when missing.
 */
export function checkAgentSnapshotCapability(
  snapshot: Partial<RuntimeSnapshot> | undefined,
  flag: AgentCapabilityFlag,
): { supported: true } | { supported: false; reason: 'UNSUPPORTED_RUNTIME'; fallback: string } {
  const unsupported = (message: string) => ({
    supported: false as const,
    reason: 'UNSUPPORTED_RUNTIME' as const,
    fallback: message,
  })
  switch (flag) {
    case 'agentOperationsSupported':
      if (snapshot?.agentOperationsSupported !== true)
        return unsupported('Update the runtime to use durable agent operations.')
      return { supported: true }
    case 'agentOperationCapabilitiesSupported':
      if (snapshot?.agentOperationCapabilitiesSupported !== true)
        return unsupported('Update the runtime to inspect effective agent operation capabilities.')
      return { supported: true }
    case 'agentGitMutationsSupported':
      if (snapshot?.agentGitMutationsSupported !== true)
        return unsupported('Update the runtime to run structured Git write mutations.')
      return { supported: true }
    case 'agentForgeMutationsSupported':
      if (snapshot?.agentForgeMutationsSupported !== true)
        return unsupported('Update the runtime to run pull request mutations.')
      return { supported: true }
    case 'agentReviewMutationsSupported':
      if (snapshot?.agentReviewMutationsSupported !== true)
        return unsupported('Update the runtime to publish structured code review mutations.')
      return { supported: true }
    case 'agentThreadControlSupported':
      if (snapshot?.agentThreadControlSupported !== true)
        return unsupported('Update the runtime to use structured thread control mutations.')
      return { supported: true }
    case 'agentWorkspaceBundlesSupported':
      if (snapshot?.agentWorkspaceBundlesSupported !== true)
        return unsupported('Update the runtime to transfer workspace bundles across machines.')
      return { supported: true }
    case 'agentEventConditionsSupported':
      if (snapshot?.agentEventConditionsSupported !== true)
        return unsupported('Update the runtime to subscribe to agent event watches.')
      return { supported: true }
    case 'agentUiFlowsSupported':
      if (snapshot?.agentUiFlowsSupported !== true)
        return unsupported('Update the runtime to run structured UI verification flows.')
      return { supported: true }
    case 'agentRoomParticipationSupported':
      if (snapshot?.agentRoomParticipationSupported !== true)
        return unsupported('Update the runtime to participate in Bot Rooms and Bot asks.')
      return { supported: true }
    case 'agentDesktopCuaSupported':
      if (snapshot?.agentDesktopCuaSupported !== true)
        return unsupported('Update the runtime to use approval-gated desktop computer use.')
      return { supported: true }
    case 'agentPrepareProposalsSupported':
      if (snapshot?.agentPrepareProposalsSupported !== true)
        return unsupported('Update the runtime to prepare human-approved proposals.')
      return { supported: true }
    case 'agentExperimentsSupported':
      if (snapshot?.agentExperimentsSupported !== true)
        return unsupported('Update the runtime to run isolated agent experiments.')
      return { supported: true }
  }
}

/**
 * Compute effective agent-callable capabilities for `studio_discover` so agents can tell
 * whether a tool or action is allowed, read-only, approval-gated, or denied before calling it.
 */
export function describeEffectiveAgentCapabilities(
  grant: RunPolicy,
  snapshot?: Partial<RuntimeSnapshot>,
): EffectiveCapabilityEntry[] {
  const unrestricted = isUnrestrictedCommandGrant(grant)
  return AGENT_ENDPOINT_POLICIES.map((policy) => {
    if (snapshot && policy.capabilityFlag) {
      const support = checkAgentSnapshotCapability(
        snapshot,
        policy.capabilityFlag as AgentCapabilityFlag,
      )
      if (!support.supported) {
        return {
          tool: policy.tool,
          endpoint: policy.endpoint,
          scope: policy.scope,
          approval: policy.approval,
          access: 'denied' as const,
          reason: support.reason,
          capabilityFlag: policy.capabilityFlag,
        }
      }
    }
    if (policy.requiresBot && !grant.memoryScopes.includes('bot')) {
      return {
        tool: policy.tool,
        endpoint: policy.endpoint,
        scope: policy.scope,
        approval: policy.approval,
        access: 'denied' as const,
        reason: 'BOT_ONLY' as const,
        ...(policy.capabilityFlag ? { capabilityFlag: policy.capabilityFlag } : {}),
      }
    }
    if (
      policy.requiresBotSuggest &&
      !(grant.botSuggestEnabled || grant.memoryScopes.includes('bot'))
    ) {
      return {
        tool: policy.tool,
        endpoint: policy.endpoint,
        scope: policy.scope,
        approval: policy.approval,
        access: 'denied' as const,
        reason: 'FEATURE_DISABLED' as const,
        ...(policy.capabilityFlag ? { capabilityFlag: policy.capabilityFlag } : {}),
      }
    }
    if (grant.readOnly) {
      if (
        policy.access === 'write' ||
        policy.access === 'command' ||
        policy.access === 'external'
      ) {
        return {
          tool: policy.tool,
          endpoint: policy.endpoint,
          scope: policy.scope,
          approval: policy.approval,
          access: 'denied' as const,
          reason: 'READ_ONLY' as const,
          ...(policy.capabilityFlag ? { capabilityFlag: policy.capabilityFlag } : {}),
        }
      }
      if (policy.access === 'mixed' && policy.readOnlyActions) {
        return {
          tool: policy.tool,
          endpoint: policy.endpoint,
          scope: policy.scope,
          approval: policy.approval,
          access: 'read_only_subset' as const,
          reason: 'READ_ONLY' as const,
          allowedActions: policy.readOnlyActions,
          ...(policy.capabilityFlag ? { capabilityFlag: policy.capabilityFlag } : {}),
        }
      }
    }
    if (!unrestricted && policy.commandActions?.includes('*')) {
      return {
        tool: policy.tool,
        endpoint: policy.endpoint,
        scope: policy.scope,
        approval: policy.approval,
        access: 'denied' as const,
        reason: 'COMMAND_ACCESS_REQUIRED' as const,
        ...(policy.capabilityFlag ? { capabilityFlag: policy.capabilityFlag } : {}),
      }
    }
    return {
      tool: policy.tool,
      endpoint: policy.endpoint,
      scope: policy.scope,
      approval: policy.approval,
      access: policy.approval === 'human' ? ('approval_required' as const) : ('allowed' as const),
      ...(!unrestricted && policy.commandActions?.length
        ? { restrictedActions: policy.commandActions }
        : {}),
      ...(policy.capabilityFlag ? { capabilityFlag: policy.capabilityFlag } : {}),
    }
  })
}
