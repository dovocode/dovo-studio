import {
  effectivePermissionPolicy,
  isAntigravityAcp,
  type Agent,
  type PermissionPolicy,
} from '@dovo/protocol'
import type { AcpLaunch, AgentRun } from '../../execution/types.js'
import { toolPolicyDisposition } from '../shared/permission-policy.js'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, sep } from 'node:path'

export function acpPermissionProvider(launch: AcpLaunch, agent: Pick<Agent, 'acpInstallationId'>) {
  if (launch.authentication === 'grok') return 'grok'
  if (isAntigravityAcp(agent.acpInstallationId, launch.command, launch.args)) return 'antigravity'
  if (
    launch.args.includes('--agent-engine=v3') &&
    (agent.acpInstallationId === 'kiro' ||
      /^kiro-cli(?:\.exe|\.cmd)?$/i.test(launch.command.split(/[\\/]/).at(-1) ?? ''))
  )
    return 'kiro'
}

export type AcpPermissionProvider = ReturnType<typeof acpPermissionProvider>

export type AcpPermissionTool = {
  name?: string | null
  title?: string | null
  kind?: string | null
  locations?: unknown
  content?: unknown
  rawInput?: unknown
  _meta?: Record<string, unknown> | null
}

// Pure read-only, conversation, progress, and human-review-only Dovo tools.
// None of these execute unapproved mutations in any access mode.
const DOVO_TASK_ALWAYS_SAFE_TOOLS = new Set([
  'ask_question',
  'a2ui',
  'todos',
  'skill_read',
  'dovo_help',
  'conversation_read',
  'thread_prepare',
  'response_prepare',
  'automation_list',
  'automation_prepare',
  'workflow',
  'vision',
  'propose_skill',
  'bot_history',
  'bot_suggest',
  'task_checkpoint',
  'memory_list',
  'memory_read',
  'artifact_list',
  'artifact_read',
  'devices',
  'studio_discover',
  'studio_diagnostics',
  'subagent_list',
  'subagent_read',
  'subagent_wait',
  'recall_context',
  'live_preview',
  'check_file_collisions',
  'analyze_blast_radius',
  'daily_digest',
  'export_session_brief',
  'linked_pr_plan',
  'propose_project_rule',
  'env_doctor',
  'visual_diff',
])

// Human-reviewed writable-only cards (never execute anything until the user submits the card).
const DOVO_TASK_HUMAN_REVIEWED_WRITABLE_TOOLS = new Set(['secure_input'])

// Multi-action or delegation Dovo tools whose write actions are rejected by Dovo's
// server and credential checks when DOVO_TASK_READ_ONLY=1 is enforced.
const DOVO_TASK_READ_ONLY_GATED_TOOLS = new Set([
  'code',
  'browser',
  'device',
  'linked_projects',
  'pipeline_ci',
  'dashboards',
  'studio_extensions',
  'studio_threads',
  'studio_automations',
  'studio_browsers',
  'studio_ui',
  'mcp_events',
  'subagent_spawn',
  'subagent_spawn_many',
  'subagent_send',
  'subagent_answer',
  'subagent_cancel',
  'bot_mcp',
  'bot_wakeup',
  'bot_item',
  'model_race',
  'diff_hunks',
  'second_model_review',
  'checkpoint_rewind',
  'context_control',
  'terminal_query',
  'forge_work',
  'code_review',
  'worktree_ops',
  'operation',
  'watch',
  'usage_telemetry',
  'workspace_intel',
  'doc_extract',
  'dev_servers',
  'verify_run',
  'ui_flow',
  'artifact_comments',
])

/** Merge ACP tool updates without letting null/undefined patch fields erase earlier metadata. */
export function mergeAcpToolCall<T extends Record<string, unknown>>(
  previous: T | undefined,
  patch: T,
): T {
  const merged: Record<string, unknown> = { ...previous }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === null) continue
    if (key === '_meta') {
      const priorMeta = record(merged._meta)
      const nextMeta = record(value)
      merged._meta = nextMeta ? { ...priorMeta, ...nextMeta } : value
    } else {
      merged[key] = value
    }
  }
  return merged as T
}

function extractDovoTaskToolName(
  candidate: string,
  allowSingleUnderscore: boolean,
): string | undefined {
  const trimmed = candidate.trim().replace(/^default_api:/i, '')
  const mcpCall = /^mcp\(\s*dovo_task\s*[:/]\s*([a-z0-9_]+)\s*\)$/i.exec(trimmed)
  if (mcpCall) return mcpCall[1]!.toLowerCase()
  const qualified =
    /^(?:mcp__dovo_task__|mcp[:/]\s*dovo_task\s*[:/]\s*|@?dovo_task(?:___|__|\s*[./:·-]\s*))([a-z0-9_]+)(?:\s*\(\s*mcp\s*\))?$/i.exec(
      trimmed,
    )
  if (qualified) return qualified[1]!.toLowerCase()
  const parenthetical = /^([a-z0-9_]+)\s*\(\s*dovo_task(?:\s+mcp\s+server)?\s*\)$/i.exec(trimmed)
  if (parenthetical) return parenthetical[1]!.toLowerCase()
  if (allowSingleUnderscore) {
    const single = /^(?:mcp_)?dovo_task_([a-z0-9_]+)$/i.exec(trimmed)
    if (single) return single[1]!.toLowerCase()
  }
  return undefined
}

function ownedDovoTaskTool(
  run: AgentRun,
  tool?: AcpPermissionTool,
): { name: string; readOnly: boolean } | undefined {
  if (!tool || !run.taskId || run.tools === 'none') return undefined
  const servers = run.agent.resources?.mcpServers ?? []
  const dovoServer = servers.find(
    (server) =>
      server.enabled &&
      server.name === 'dovo_task' &&
      (server.envValues?.DOVO_TASK_ID === run.taskId ||
        server.headerValues?.['X-Dovo-Task-Id'] === run.taskId),
  )
  if (!dovoServer) return undefined
  // Single-underscore `mcp_dovo_task_*` / `dovo_task_*` is unambiguous only when no other
  // enabled MCP server can share that prefix (e.g. a server named `dovo` or `dovo_task_*`).
  const allowSingleUnderscore = !servers.some(
    (server) =>
      server.enabled &&
      server.name !== 'dovo_task' &&
      (server.name === 'dovo' || server.name.startsWith('dovo_task')),
  )
  const hasHttpBinding =
    !!dovoServer.url &&
    dovoServer.headerValues?.['X-Dovo-Task-Id'] === run.taskId &&
    !!dovoServer.headerValues?.Authorization
  const readOnly =
    dovoServer.envValues?.DOVO_TASK_READ_ONLY === '1' ||
    (hasHttpBinding && dovoServer.envValues?.DOVO_TASK_READ_ONLY === undefined)
  const meta = record(tool._meta)
  const mcp = record(meta?.mcp)
  if (mcp && (typeof mcp.server === 'string' || typeof mcp.serverName === 'string')) {
    const server = typeof mcp.server === 'string' ? mcp.server : mcp.serverName
    if (server !== 'dovo_task') return undefined
    const raw =
      typeof mcp.tool === 'string'
        ? mcp.tool
        : typeof mcp.toolName === 'string'
          ? mcp.toolName
          : undefined
    return raw && /^[a-z0-9_]+$/i.test(raw) ? { name: raw.toLowerCase(), readOnly } : undefined
  }
  const metaServer =
    typeof meta?.mcpServer === 'string'
      ? meta.mcpServer
      : typeof meta?.serverName === 'string'
        ? meta.serverName
        : undefined
  if (metaServer) {
    if (metaServer !== 'dovo_task') return undefined
    const raw =
      typeof meta?.tool === 'string'
        ? meta.tool
        : typeof meta?.toolName === 'string'
          ? meta.toolName
          : undefined
    return raw && /^[a-z0-9_]+$/i.test(raw) ? { name: raw.toLowerCase(), readOnly } : undefined
  }
  const claudeMeta = record(meta?.claudeCode)
  if (typeof claudeMeta?.toolName === 'string') {
    const parsed = extractDovoTaskToolName(claudeMeta.toolName, false)
    return parsed ? { name: parsed, readOnly } : undefined
  }
  if (typeof tool.name === 'string' && tool.name.trim()) {
    const parsed = extractDovoTaskToolName(tool.name, allowSingleUnderscore)
    if (parsed) return { name: parsed, readOnly }
  }
  // Lazy MCP wrapper tools (e.g. Antigravity `call_mcp_tool`) pass server/tool in rawInput.
  const rawInput = record(tool.rawInput)
  if (rawInput) {
    const inputServer =
      typeof rawInput.ServerName === 'string'
        ? rawInput.ServerName
        : typeof rawInput.serverName === 'string'
          ? rawInput.serverName
          : typeof rawInput.server === 'string'
            ? rawInput.server
            : undefined
    const inputTool =
      typeof rawInput.ToolName === 'string'
        ? rawInput.ToolName
        : typeof rawInput.toolName === 'string'
          ? rawInput.toolName
          : typeof rawInput.tool === 'string'
            ? rawInput.tool
            : undefined
    if (inputServer === 'dovo_task' && inputTool && /^[a-z0-9_]+$/i.test(inputTool)) {
      return { name: inputTool.toLowerCase(), readOnly }
    }
  }
  // Older ACP v1 adapters or wrapper tools may put the exact qualified MCP tool name in `title`.
  // Never trust display titles when the call carries a native mutating/execution kind or file locations.
  if (
    (tool.kind == null || ['other', 'read', 'search', 'think', 'fetch'].includes(tool.kind)) &&
    !(Array.isArray(tool.locations) && tool.locations.length > 0) &&
    typeof tool.title === 'string' &&
    tool.title.trim()
  ) {
    const parsed = extractDovoTaskToolName(tool.title, allowSingleUnderscore)
    if (parsed) return { name: parsed, readOnly }
  }
  return undefined
}

export async function acpPermissionDisposition(
  run: AgentRun,
  operation: Parameters<typeof toolPolicyDisposition>[1],
  provider: AcpPermissionProvider,
  tool?: AcpPermissionTool,
) {
  const disposition = toolPolicyDisposition(run, operation)
  const policy = effectivePermissionPolicy(run.agent, { textOnly: run.tools === 'none' })
  if (policy.textOnly) return 'deny'
  const dovoTool = ownedDovoTaskTool(run, tool)
  if (run.coordinatorOnly) return dovoTool || operation === 'read' ? 'allow' : 'deny'
  if (dovoTool) {
    if (DOVO_TASK_ALWAYS_SAFE_TOOLS.has(dovoTool.name)) return 'allow'
    if (!policy.readOnly && DOVO_TASK_HUMAN_REVIEWED_WRITABLE_TOOLS.has(dovoTool.name))
      return 'allow'
    if (policy.readOnly && dovoTool.readOnly && DOVO_TASK_READ_ONLY_GATED_TOOLS.has(dovoTool.name))
      return 'allow'
  }
  if (
    disposition !== 'deny' &&
    (provider === 'antigravity' || provider === 'grok') &&
    policy.automaticReview
  )
    return 'ask'
  if (
    disposition === 'allow' &&
    operation === 'edit' &&
    policy.autoAcceptEdits &&
    !run.sandbox &&
    !(await editInThreadFolders(run, tool))
  )
    return 'ask'
  return disposition
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>
}

async function existingAncestor(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const entry = await lstat(path).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== 'ENOENT') throw cause
    })
    if (entry || dirname(path) === path) throw error
    return existingAncestor(dirname(path))
  }
}

async function editInThreadFolders(
  run: AgentRun,
  tool: Parameters<typeof acpPermissionDisposition>[3],
) {
  const paths: unknown[] = []
  if (Array.isArray(tool?.locations)) {
    for (const location of tool.locations) paths.push(record(location)?.path)
  }
  if (Array.isArray(tool?.content)) {
    for (const item of tool.content) {
      const diff = record(item)
      if (diff?.type !== 'diff') continue
      if (Array.isArray(diff.changes)) {
        for (const change of diff.changes) paths.push(record(change)?.path)
      } else paths.push(diff.path)
    }
  }
  const input = record(tool?.rawInput)
  for (const key of ['path', 'filePath', 'file_path']) {
    if (input && key in input) paths.push(input[key])
  }
  if (!paths.length) return false
  const roots = await Promise.all(
    [
      run.cwd,
      ...(run.linkedDirectories ?? [])
        .filter((link) => link.access === 'edit')
        .map((link) => link.path),
    ].map((root) => realpath(root).catch(() => undefined)),
  )
  for (const path of new Set(paths)) {
    if (
      typeof path !== 'string' ||
      !path.trim() ||
      path.includes('\0') ||
      path.split(/[\\/]/).includes('..') ||
      (!isAbsolute(path) && /^[a-z]:/i.test(path))
    )
      return false
    const absolute = isAbsolute(path) ? path : run.cwd + sep + path
    const resolved = await existingAncestor(absolute).catch(() => undefined)
    if (
      !resolved ||
      !roots.some((root) => {
        if (!root) return false
        const rel = relative(root, resolved)
        return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
      })
    )
      return false
  }
  return true
}

export function acpReadOnlyMode(choices: readonly string[]) {
  return choices.find((id) => /^(plan|read[-_ ]?only)$/i.test(id.slice(id.lastIndexOf('#') + 1)))
}

export function antigravityPermissionMode(
  choices: readonly string[],
  requested: string | undefined,
  agent: PermissionPolicy,
  restrictive: boolean,
) {
  if (restrictive) return acpReadOnlyMode(choices)
  const policy = effectivePermissionPolicy(agent)
  const unrestricted = agent.permission === 'full-access' && policy.approvalPolicy === 'never'
  const canUseAuto = policy.automaticReview || unrestricted
  // agy can reject yolo and auto_edit even when they are listed. Use its approval
  // requests in default, and use native Auto only when the session offers it.
  if (requested && choices.includes(requested)) {
    if (requested === 'default' || acpReadOnlyMode([requested])) return requested
    if (requested === 'auto' && canUseAuto) return requested
    if (requested === 'accept-edits' && (policy.autoAcceptEdits || unrestricted)) return requested
    if (unrestricted && !['auto', 'yolo', 'auto_edit'].includes(requested)) return requested
  }
  if (policy.automaticReview && choices.includes('auto')) return 'auto'
  return choices.includes('default') ? 'default' : undefined
}

export function acpPermissionModeOption(option: { category?: string | null }, id: string) {
  return (
    option.category === 'mode' ||
    option.category === 'collaboration_mode' ||
    (!option.category && id === 'mode')
  )
}

export function kiroAutopilot(agent: Partial<PermissionPolicy>) {
  return agent.permission === 'full-access' && !agent.approvalPolicy && !agent.sandboxMode
    ? 'on'
    : 'off'
}
