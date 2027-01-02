import { directorCoreTools } from './director-schemas.js'
import { z } from 'zod'

export const codeFileAliases = new Map([
  ['read', 'read_file'],
  ['readFiles', 'read_files'],
  ['multiEdit', 'multi_edit'],
  ['grep', 'search'],
  ['ls', 'list_files'],
])

export const codeCatalogQuery = z.string().max(256).optional()
const codeCatalogTool = z
  .object({
    name: z.string(),
    description: z.string().optional(),
    inputSchema: z.record(z.string(), z.unknown()).optional(),
    source: z.string().optional(),
    origin: z.string().optional(),
    server: z.string().optional(),
  })
  .passthrough()
export const codeCatalog = z.object({ tools: z.array(codeCatalogTool) })

export type CodeCatalogTool = z.infer<typeof codeCatalogTool>

const domainToolSearchTerms: Readonly<Record<string, string>> = {
  knowledge_brain: 'embeddings vector fts5 semantic episodic recall lessons',
  capability_lease: 'permissions grants expiry revoke risk',
  egress_proxy: 'firewall proxy domains allowlist outbound vpn',
  decision_deck: 'approvals triage inbox autopilot runaway budget',
  bug_capsule: 'har console clipping overflow viewport contrast diagnostics',
  proof_ledger: 'attestation signature ed25519 receipt notes integrity',
  sovereign_app: 'bundles migration rollback pin sqlite',
  mission_program: 'charter governance kpi squad budget constitutional',
  client_vault: 'isolation clients namespace sandbox root',
  frontier_ops:
    'mesh migration ownership collision dvr webrtc optimizer benchmark architecture worktree',
  tactic_commons:
    'tactic capsule ast rewrite zero-ip fork behavioral obligation blind prover quickjs',
  counterfactual_sovereignty:
    'variational dry-run witness race invariant owner replica beliefs dark code coverage',
  protocol_compiler: 'mealy state machine probe lease sqlite escape hatch mcp',
  meshware: 'protocol kernel quickjs durable state hkdf capability lattice schema lens oracle gate',
}

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'can',
  'do',
  'dovo',
  'for',
  'from',
  'get',
  'how',
  'i',
  'in',
  'into',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'our',
  'please',
  'show',
  'that',
  'the',
  'this',
  'to',
  'tool',
  'tools',
  'use',
  'using',
  'what',
  'which',
  'with',
])

const SYNONYMS: Record<string, readonly string[]> = {
  pr: ['pull', 'request', 'forge', 'merge'],
  pull: ['pr', 'forge'],
  forge: ['pr', 'pull', 'github', 'gitlab', 'issue'],
  xlsx: ['spreadsheet', 'excel', 'doc', 'extract', 'sheet'],
  csv: ['spreadsheet', 'doc', 'extract'],
  excel: ['spreadsheet', 'xlsx', 'doc', 'extract'],
  sheet: ['spreadsheet', 'xlsx', 'doc', 'extract'],
  spreadsheet: ['xlsx', 'csv', 'sheet', 'doc', 'extract'],
  pdf: ['doc', 'extract', 'document'],
  rtf: ['doc', 'extract', 'document'],
  document: ['doc', 'extract', 'pdf', 'spreadsheet'],
  cost: ['spend', 'usage', 'telemetry', 'token', 'budget'],
  spend: ['cost', 'usage', 'telemetry', 'token'],
  billing: ['spend', 'usage', 'telemetry', 'quota'],
  budget: ['spend', 'usage', 'telemetry', 'quota', 'context'],
  token: ['usage', 'telemetry', 'spend', 'context'],
  quota: ['usage', 'telemetry'],
  screenshot: ['visual', 'diff', 'image', 'vision', 'capture'],
  png: ['visual', 'diff', 'screenshot', 'image'],
  image: ['visual', 'diff', 'screenshot', 'vision'],
  compare: ['diff', 'visual'],
  history: ['recall', 'context', 'semantic', 'past', 'session', 'conversation'],
  past: ['recall', 'context', 'history', 'session', 'conversation'],
  conversation: ['thread', 'session', 'recall', 'history'],
  session: ['thread', 'conversation', 'recall', 'history'],
  exception: ['error', 'issue', 'sentry', 'crash', 'bug'],
  crash: ['error', 'issue', 'sentry', 'exception'],
  bug: ['issue', 'finding', 'error', 'review'],
  finding: ['review', 'issue', 'diagnostic'],
  workflow: ['automation', 'routine', 'pipeline', 'phase'],
  routine: ['automation', 'workflow'],
  health: ['doctor', 'env', 'diagnostic', 'status'],
  doctor: ['env', 'health', 'diagnostic'],
  disk: ['env', 'doctor', 'health'],
  auth: ['env', 'doctor', 'health'],
  grep: ['search', 'find', 'ripgrep'],
  find: ['search', 'list', 'grep'],
  triage: ['deck', 'leapfrog', 'inbox', 'pending'],
  deck: ['triage', 'leapfrog'],
  rewind: ['checkpoint', 'revert', 'undo', 'rollback'],
  revert: ['rewind', 'checkpoint', 'discard', 'rollback'],
  hunk: ['diff', 'git', 'stage'],
  worktree: ['git', 'branch', 'checkout'],
  server: ['dev', 'port', 'preview', 'logs'],
  port: ['dev', 'server', 'forward', 'preview'],
  terminal: ['bash', 'shell', 'command', 'osc', 'block'],
  shell: ['bash', 'terminal', 'command'],
  draft: ['prepare', 'review'],
  iphone: ['device', 'ios', 'simulator', 'mobile'],
  android: ['device', 'simulator', 'mobile'],
  ios: ['device', 'iphone', 'simulator', 'mobile'],
  commit: ['git', 'stage', 'push', 'prepare'],
  brief: ['decision', 'adr', 'spec', 'prototype', 'work'],
  decision: ['brief', 'adr', 'ruling', 'supersede'],
  adr: ['brief', 'decision', 'ruling'],
  push: ['git', 'commit', 'branch', 'prepare'],
  publish: ['pr', 'review', 'forge', 'comment', 'artifact'],
  queue: ['thread', 'schedule', 'steer', 'studio'],
  steer: ['thread', 'queue', 'studio'],
  fork: ['thread', 'side', 'branch', 'studio'],
  handoff: ['thread', 'transfer', 'remote', 'bundle', 'computer'],
  bundle: ['workspace', 'transfer', 'remote', 'handoff', 'diff'],
  bisect: ['verify', 'regression', 'commit', 'test'],
  reserve: ['device', 'lease', 'lock', 'simulator'],
  lease: ['device', 'reserve', 'lock'],
  room: ['bot', 'blackboard', 'claim', 'coordination'],
  ask: ['bot', 'question', 'request'],
  desktop: ['cua', 'screen', 'remote', 'ui'],
  cua: ['desktop', 'gui', 'click', 'type'],
  receipt: ['operation', 'durable', 'wait', 'evidence'],
  flow: ['ui', 'replay', 'assert', 'browser', 'device'],
  proposal: ['prepare', 'mcp', 'bot', 'report', 'share'],
  section: ['overview', 'filter', 'sidebar', 'group', 'bucket', 'organize', 'custom'],
  filter: ['section', 'overview', 'rule', 'sidebar', 'group'],
  sidebar: ['section', 'overview', 'filter', 'group'],
  overview: ['section', 'filter', 'sidebar', 'organize'],
  organize: ['section', 'overview', 'filter', 'group'],
  settle: ['thread', 'done', 'close', 'reopen', 'unsettle'],
  unsettle: ['settle', 'reopen', 'thread'],
  reopen: ['unsettle', 'settle', 'thread'],
}

function stemToken(token: string): string {
  if (token.length <= 3) return token
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`
  if (token.endsWith('sses')) return token.slice(0, -2)
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3)
  if (token.endsWith('ed') && token.length > 4 && !token.endsWith('eed')) return token.slice(0, -2)
  if (token.endsWith('es') && token.length > 4 && /(ch|sh|x|z|s)es$/.test(token))
    return token.slice(0, -2)
  if (
    token.endsWith('s') &&
    !token.endsWith('ss') &&
    !token.endsWith('us') &&
    !token.endsWith('is')
  )
    return token.slice(0, -1)
  return token
}

export function tokenizeCatalogText(text: string, dropStopwords = false): string[] {
  const split = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
  const filtered = dropStopwords ? split.filter((t) => !STOPWORDS.has(t)) : split
  const source = filtered.length ? filtered : split
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of source) {
    const stemmed = stemToken(raw)
    for (const candidate of raw === stemmed ? [raw] : [raw, stemmed]) {
      if (!seen.has(candidate)) {
        seen.add(candidate)
        out.push(candidate)
      }
    }
  }
  return out
}

export type ToolSchemaSummary = {
  actions: string[]
  actionField: 'action' | 'command.action' | null
  required: string[]
  properties: string[]
  propertyText: string
}

function collectSchemaMeta(
  schema: Record<string, unknown> | undefined,
  depth = 0,
): {
  actions: Set<string>
  commandActions: Set<string>
  required: Set<string>
  properties: Set<string>
  descriptions: string[]
} {
  const actions = new Set<string>()
  const commandActions = new Set<string>()
  const required = new Set<string>()
  const properties = new Set<string>()
  const descriptions: string[] = []
  if (!schema || typeof schema !== 'object' || depth > 4) {
    return { actions, commandActions, required, properties, descriptions }
  }

  const readActionEnum = (node: unknown, target: Set<string>) => {
    if (!node || typeof node !== 'object') return
    const record = node as Record<string, unknown>
    if (typeof record.const === 'string') target.add(record.const)
    if (Array.isArray(record.enum)) {
      for (const value of record.enum) {
        if (typeof value === 'string') target.add(value)
      }
    }
  }

  if (depth === 0 && Array.isArray(schema.required)) {
    for (const key of schema.required) {
      if (typeof key === 'string') required.add(key)
    }
  }

  const props = schema.properties
  if (props && typeof props === 'object' && !Array.isArray(props)) {
    for (const [key, propSchema] of Object.entries(props as Record<string, unknown>)) {
      if (depth === 0) properties.add(key)
      if (propSchema && typeof propSchema === 'object') {
        const record = propSchema as Record<string, unknown>
        if (typeof record.description === 'string') descriptions.push(record.description)
        if (key === 'action') {
          readActionEnum(record, depth === 0 ? actions : commandActions)
        }
        if (key === 'command' && depth === 0) {
          const nested = collectSchemaMeta(record, depth + 1)
          for (const a of nested.actions) commandActions.add(a)
          for (const a of nested.commandActions) commandActions.add(a)
          for (const d of nested.descriptions) descriptions.push(d)
        }
      }
    }
  }

  for (const branchKey of ['anyOf', 'oneOf'] as const) {
    const branches = schema[branchKey]
    if (!Array.isArray(branches)) continue
    for (const branch of branches) {
      if (!branch || typeof branch !== 'object') continue
      const nested = collectSchemaMeta(branch as Record<string, unknown>, depth + 1)
      for (const a of nested.actions) {
        if (depth === 0) actions.add(a)
        else commandActions.add(a)
      }
      for (const a of nested.commandActions) commandActions.add(a)
      const branchProps = (branch as Record<string, unknown>).properties
      if (depth === 0 && branchProps && typeof branchProps === 'object') {
        for (const [key, propSchema] of Object.entries(branchProps as Record<string, unknown>)) {
          properties.add(key)
          if (key === 'action') readActionEnum(propSchema, actions)
        }
      }
      for (const d of nested.descriptions) descriptions.push(d)
    }
  }

  return { actions, commandActions, required, properties, descriptions }
}

export function extractToolSchemaSummary(tool: CodeCatalogTool): ToolSchemaSummary {
  const meta = collectSchemaMeta(tool.inputSchema)
  const hasTopActions = meta.actions.size > 0
  const hasCommandActions = meta.commandActions.size > 0
  const actionList = hasTopActions
    ? [...meta.actions]
    : hasCommandActions
      ? [...meta.commandActions]
      : []
  return {
    actions: actionList,
    actionField: hasTopActions ? 'action' : hasCommandActions ? 'command.action' : null,
    required: [...meta.required],
    properties: [...meta.properties],
    propertyText: [...meta.properties, ...actionList, ...meta.descriptions].join(' '),
  }
}

const MAX_SUMMARY_DESCRIPTION_CHARS = 140

export function summarizeCodeTool(tool: CodeCatalogTool): Record<string, unknown> {
  const schema = extractToolSchemaSummary(tool)
  const description = tool.description
    ? tool.description.length > MAX_SUMMARY_DESCRIPTION_CHARS
      ? `${tool.description.slice(0, MAX_SUMMARY_DESCRIPTION_CHARS - 1).trimEnd()}…`
      : tool.description
    : undefined
  const summary: Record<string, unknown> = {
    name: tool.name,
    ...(tool.source ? { source: tool.source } : {}),
    ...(tool.origin ? { origin: tool.origin } : {}),
    ...(tool.server ? { server: tool.server } : {}),
    ...(description ? { description } : {}),
  }
  if (schema.actions.length) {
    summary[schema.actionField === 'command.action' ? 'commandActions' : 'actions'] = schema.actions
  }
  if (schema.required.length) summary.required = schema.required
  if (schema.properties.length) summary.properties = schema.properties
  return summary
}

function findActionBranch(
  schema: Record<string, unknown> | undefined,
  action: string,
  depth = 0,
): Record<string, unknown> | undefined {
  if (!schema || typeof schema !== 'object' || depth > 4) return undefined
  for (const key of ['anyOf', 'oneOf'] as const) {
    const branches = schema[key]
    if (!Array.isArray(branches)) continue
    for (const branch of branches) {
      if (!branch || typeof branch !== 'object') continue
      const branchRec = branch as Record<string, unknown>
      const props = branchRec.properties
      if (props && typeof props === 'object') {
        const actionSchema = (props as Record<string, unknown>).action
        if (actionSchema && typeof actionSchema === 'object') {
          const rec = actionSchema as Record<string, unknown>
          if (rec.const === action) return branchRec
          if (Array.isArray(rec.enum) && rec.enum.includes(action)) {
            return branchRec
          }
        }
      }
      const nested = findActionBranch(branchRec, action, depth + 1)
      if (nested) return nested
    }
  }
  return undefined
}

function narrowBranchForAction(
  branch: Record<string, unknown>,
  action: string,
): Record<string, unknown> {
  const props = branch.properties
  if (!props || typeof props !== 'object' || Array.isArray(props)) return branch
  const propsRec = props as Record<string, unknown>
  const actionSchema = propsRec.action
  if (!actionSchema || typeof actionSchema !== 'object' || Array.isArray(actionSchema)) {
    return branch
  }
  const actionRec = actionSchema as Record<string, unknown>
  if (!Array.isArray(actionRec.enum)) return branch
  const narrowedAction: Record<string, unknown> = { ...actionRec, const: action }
  delete narrowedAction.enum
  return {
    ...branch,
    properties: {
      ...propsRec,
      action: narrowedAction,
    },
  }
}

function collectReachableDefs(
  root: unknown,
  allDefs: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!allDefs || typeof allDefs !== 'object') return undefined
  const needed = new Set<string>()
  const queue: unknown[] = [root]
  while (queue.length > 0) {
    const node = queue.pop()
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) {
      for (const item of node) queue.push(item)
      continue
    }
    const rec = node as Record<string, unknown>
    if (typeof rec.$ref === 'string') {
      const match = /^#\/\$defs\/(.+)$/.exec(rec.$ref)
      const defName = match?.[1]
      if (defName && Object.hasOwn(allDefs, defName) && !needed.has(defName)) {
        needed.add(defName)
        queue.push(allDefs[defName])
      }
    }
    for (const [k, v] of Object.entries(rec)) {
      if (k === '$defs') continue
      if (v && typeof v === 'object') queue.push(v)
    }
  }
  if (!needed.size) return undefined
  const filtered: Record<string, unknown> = {}
  for (const name of needed) filtered[name] = allDefs[name]
  return filtered
}

/** Project a multi-action tool's authoritative JSON Schema down to a single action branch plus
 * only its reachable `$defs`, shrinking huge command unions (such as `studio_threads` and
 * `studio_automations`) by >95% without losing any validation constraint for that action. */
export function projectToolActionSchema(
  tool: CodeCatalogTool,
  action: string,
): CodeCatalogTool | undefined {
  const inputSchema = tool.inputSchema
  if (!inputSchema || typeof inputSchema !== 'object') return undefined
  const allDefs =
    inputSchema.$defs && typeof inputSchema.$defs === 'object' && !Array.isArray(inputSchema.$defs)
      ? (inputSchema.$defs as Record<string, unknown>)
      : undefined
  const rootProps =
    inputSchema.properties &&
    typeof inputSchema.properties === 'object' &&
    !Array.isArray(inputSchema.properties)
      ? (inputSchema.properties as Record<string, unknown>)
      : undefined
  const cmdSchema =
    rootProps?.command && typeof rootProps.command === 'object' && !Array.isArray(rootProps.command)
      ? (rootProps.command as Record<string, unknown>)
      : undefined

  // Case 1: command-wrapped discriminated union (e.g. studio_threads, studio_automations)
  if (cmdSchema) {
    const cmdBranch = findActionBranch(cmdSchema, action)
    if (cmdBranch) {
      const narrowed = narrowBranchForAction(cmdBranch, action)
      const projectedSchema: Record<string, unknown> = {
        ...inputSchema,
        properties: {
          ...rootProps,
          command: narrowed,
        },
      }
      delete projectedSchema.$defs
      const defs = collectReachableDefs(projectedSchema, allDefs)
      if (defs) projectedSchema.$defs = defs
      return {
        ...tool,
        projectedAction: action,
        inputSchema: projectedSchema,
      }
    }
  }

  // Case 2: top-level discriminated union (e.g. linked_projects, todos, git_context)
  const topBranch = findActionBranch(inputSchema, action)
  if (topBranch) {
    const narrowed = narrowBranchForAction(topBranch, action)
    const projectedSchema: Record<string, unknown> = {
      type: 'object',
      ...narrowed,
    }
    const defs = collectReachableDefs(projectedSchema, allDefs)
    if (defs) projectedSchema.$defs = defs
    return {
      ...tool,
      projectedAction: action,
      inputSchema: projectedSchema,
    }
  }

  // Case 3: flat action enum property on root object (e.g. worktree_ops, code_intel)
  const rootActionProp = rootProps?.action
  if (rootActionProp && typeof rootActionProp === 'object' && !Array.isArray(rootActionProp)) {
    const rec = rootActionProp as Record<string, unknown>
    const matchesFlat =
      rec.const === action || (Array.isArray(rec.enum) && rec.enum.includes(action))
    if (matchesFlat) {
      const narrowed = narrowBranchForAction(inputSchema, action)
      const projectedSchema: Record<string, unknown> = { ...narrowed }
      delete projectedSchema.$defs
      const defs = collectReachableDefs(projectedSchema, allDefs)
      if (defs) projectedSchema.$defs = defs
      return {
        ...tool,
        projectedAction: action,
        inputSchema: projectedSchema,
      }
    }
  }

  return undefined
}

export function formatToolSchemaHint(
  tool: CodeCatalogTool,
  suppliedArgs?: Record<string, unknown>,
): string {
  if (suppliedArgs && tool.inputSchema && typeof tool.inputSchema === 'object') {
    const topAction = typeof suppliedArgs.action === 'string' ? suppliedArgs.action : undefined
    const cmdRecord =
      suppliedArgs.command &&
      typeof suppliedArgs.command === 'object' &&
      !Array.isArray(suppliedArgs.command)
        ? (suppliedArgs.command as Record<string, unknown>)
        : undefined
    const cmdAction = typeof cmdRecord?.action === 'string' ? cmdRecord.action : undefined
    const rootProps = tool.inputSchema.properties as Record<string, unknown> | undefined
    const cmdSchema =
      rootProps?.command && typeof rootProps.command === 'object'
        ? (rootProps.command as Record<string, unknown>)
        : undefined
    const branch = topAction
      ? findActionBranch(tool.inputSchema, topAction)
      : cmdAction
        ? findActionBranch(cmdSchema, cmdAction)
        : undefined
    if (branch) {
      const actionLabel = topAction ? `action='${topAction}'` : `command.action='${cmdAction}'`
      const req = Array.isArray(branch.required)
        ? branch.required.filter((item): item is string => typeof item === 'string')
        : []
      const fields =
        branch.properties && typeof branch.properties === 'object'
          ? Object.keys(branch.properties as Record<string, unknown>)
          : []
      const parts: string[] = []
      if (req.length) parts.push(`Required: ${req.join(', ')}`)
      if (fields.length) {
        parts.push(`Fields: ${fields.slice(0, 12).join(', ')}${fields.length > 12 ? ', …' : ''}`)
      }
      if (parts.length) return `For ${actionLabel}: ${parts.join('. ')}`
    }
  }
  const schema = extractToolSchemaSummary(tool)
  const parts: string[] = []
  if (schema.required.length) parts.push(`Required: ${schema.required.join(', ')}`)
  if (schema.actions.length) {
    const label = schema.actionField === 'command.action' ? 'command.action' : 'action'
    const listed = schema.actions.slice(0, 14).join(' | ')
    parts.push(`Valid ${label}: ${listed}${schema.actions.length > 14 ? ' | …' : ''}`)
  }
  if (schema.properties.length) {
    const listed = schema.properties.slice(0, 12).join(', ')
    parts.push(`Fields: ${listed}${schema.properties.length > 12 ? ', …' : ''}`)
  }
  return parts.join('. ')
}

export type ActionCatalogEntry = {
  tool: string
  action: string
  actionField: 'action' | 'command.action'
  source?: string
  server?: string
  required: string[]
  fields: string[]
  description?: string
}

export function searchActionEntries(
  tools: readonly CodeCatalogTool[],
  query?: string,
  limit = 20,
): ActionCatalogEntry[] {
  const queryTokens = query ? tokenizeCatalogText(query, true) : []
  const candidates: Array<{ entry: ActionCatalogEntry; score: number }> = []
  for (const tool of tools) {
    const summary = extractToolSchemaSummary(tool)
    if (!summary.actionField || !summary.actions.length) continue
    const rootProps = tool.inputSchema?.properties as Record<string, unknown> | undefined
    const cmdSchema =
      rootProps?.command && typeof rootProps.command === 'object'
        ? (rootProps.command as Record<string, unknown>)
        : undefined
    const branchHost = summary.actionField === 'command.action' ? cmdSchema : tool.inputSchema
    for (const action of summary.actions) {
      const branch = findActionBranch(branchHost, action)
      const required = Array.isArray(branch?.required)
        ? branch.required.filter((item): item is string => typeof item === 'string')
        : summary.required
      const fields =
        branch?.properties && typeof branch.properties === 'object'
          ? Object.keys(branch.properties as Record<string, unknown>)
          : summary.properties
      const entry: ActionCatalogEntry = {
        tool: tool.name,
        action,
        actionField: summary.actionField,
        ...(tool.source ? { source: tool.source } : {}),
        ...(tool.server ? { server: tool.server } : {}),
        required,
        fields: fields.slice(0, 14),
        ...(tool.description
          ? {
              description:
                tool.description.length > 140
                  ? `${tool.description.slice(0, 139).trimEnd()}…`
                  : tool.description,
            }
          : {}),
      }
      if (!queryTokens.length) {
        candidates.push({ entry, score: 1 })
        continue
      }
      const actionTokens = new Set(tokenizeCatalogText(action))
      const toolTokens = new Set(tokenizeCatalogText(`${tool.name} ${tool.description ?? ''}`))
      const fieldTokens = new Set(tokenizeCatalogText(fields.join(' ')))
      let score = 0
      for (const token of queryTokens) {
        if (actionTokens.has(token)) score += 12
        else if ([...actionTokens].some((t) => t.startsWith(token) || token.startsWith(t)))
          score += 7
        if (toolTokens.has(token)) score += 6
        if (fieldTokens.has(token)) score += 3
        const syns = SYNONYMS[token]
        if (syns) {
          for (const syn of syns) {
            if (actionTokens.has(syn)) score += 5
            if (toolTokens.has(syn)) score += 2
          }
        }
      }
      if (score > 0) candidates.push({ entry, score })
    }
  }
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.tool.localeCompare(b.entry.tool) ||
      a.entry.action.localeCompare(b.entry.action),
  )
  return candidates.slice(0, limit).map((item) => item.entry)
}

export function findActionOwnerTools(
  tools: readonly CodeCatalogTool[],
  actionName: string,
): Array<{ tool: CodeCatalogTool; action: string; actionField: 'action' | 'command.action' }> {
  const target = actionName.trim().toLowerCase()
  if (!target) return []
  const matches: Array<{
    tool: CodeCatalogTool
    action: string
    actionField: 'action' | 'command.action'
  }> = []
  for (const tool of tools) {
    const summary = extractToolSchemaSummary(tool)
    if (!summary.actionField) continue
    const found = summary.actions.find((a) => a.toLowerCase() === target)
    if (found) matches.push({ tool, action: found, actionField: summary.actionField })
  }
  return matches
}

export type RankedCatalogMatch<T extends CodeCatalogTool = CodeCatalogTool> = {
  tool: T
  score: number
}

function expandQueryGroups(
  query: string,
): Array<{ raw: string; stem: string; synonyms: string[] }> {
  const split = query
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
  const nonStop = split.filter((t) => !STOPWORDS.has(t))
  const chosen = nonStop.length ? nonStop : split
  const seen = new Set<string>()
  const groups: Array<{ raw: string; stem: string; synonyms: string[] }> = []
  for (const raw of chosen) {
    const stem = stemToken(raw)
    if (seen.has(stem)) continue
    seen.add(stem)
    const syns = new Set<string>()
    for (const candidate of [raw, stem]) {
      for (const syn of SYNONYMS[candidate] ?? []) {
        syns.add(syn)
        syns.add(stemToken(syn))
      }
    }
    syns.delete(raw)
    syns.delete(stem)
    groups.push({ raw, stem, synonyms: [...syns] })
  }
  return groups
}

export function scoreCodeCatalogTool(tool: CodeCatalogTool, query: string): number {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return 1

  const nameLower = tool.name.toLowerCase()
  const descLower = (tool.description ?? '').toLowerCase()
  const serverLower = (tool.server ?? '').toLowerCase()
  const schema = extractToolSchemaSummary(tool)
  const actionsLower = schema.actions.map((a) => a.toLowerCase())

  let score = 0

  // Exact or phrase bonuses
  if (nameLower === trimmed || nameLower.replace(/_/g, ' ') === trimmed) score += 160
  else if (nameLower.includes(trimmed)) score += 70

  if (serverLower && (serverLower === trimmed || trimmed.includes(serverLower))) score += 45

  const normalizedActionQuery = trimmed.replace(/\s+/g, '_')
  if (actionsLower.includes(trimmed) || actionsLower.includes(normalizedActionQuery)) score += 95

  if (descLower.includes(trimmed)) score += 40

  // Multi-term tokenized scoring across name, server, action enums, properties, description
  const nameTokens = new Set(tokenizeCatalogText(tool.name, false))
  const serverTokens = new Set(tool.server ? tokenizeCatalogText(tool.server, false) : [])
  const actionTokens = new Set(tokenizeCatalogText(schema.actions.join(' '), false))
  const propTokens = new Set(tokenizeCatalogText(schema.propertyText, false))
  const descTokens = new Set(
    tokenizeCatalogText(
      (tool.description ?? '') + ' ' + (domainToolSearchTerms[tool.name] ?? ''),
      false,
    ),
  )

  const groups = expandQueryGroups(trimmed)
  if (!groups.length) return score

  let matchedGroups = 0
  let directHits = 0
  for (const group of groups) {
    let termBest = 0
    let isDirect = false

    const hasDirect = (set: Set<string>) => set.has(group.raw) || set.has(group.stem)
    const hasPrefix = (set: Set<string>) => {
      if (group.stem.length < 3) return false
      for (const token of set) {
        if (token.startsWith(group.stem) || (token.length >= 4 && group.stem.startsWith(token))) {
          return true
        }
      }
      return false
    }

    if (hasDirect(nameTokens)) {
      termBest = Math.max(termBest, 42)
      isDirect = true
    } else if (hasPrefix(nameTokens)) {
      termBest = Math.max(termBest, 24)
      isDirect = true
    }

    if (hasDirect(serverTokens)) {
      termBest = Math.max(termBest, 36)
      isDirect = true
    }

    if (hasDirect(actionTokens)) {
      termBest = Math.max(termBest, 38)
      isDirect = true
    } else if (hasPrefix(actionTokens)) {
      termBest = Math.max(termBest, 22)
      isDirect = true
    }

    if (hasDirect(descTokens)) {
      termBest = Math.max(termBest, 20)
      isDirect = true
    } else if (hasPrefix(descTokens)) {
      termBest = Math.max(termBest, 11)
      isDirect = true
    }

    if (hasDirect(propTokens)) {
      termBest = Math.max(termBest, 14)
      isDirect = true
    }

    if (termBest === 0 && group.synonyms.length) {
      for (const syn of group.synonyms) {
        if (nameTokens.has(syn)) termBest = Math.max(termBest, 20)
        else if (actionTokens.has(syn)) termBest = Math.max(termBest, 18)
        else if (descTokens.has(syn)) termBest = Math.max(termBest, 10)
        else if (propTokens.has(syn)) termBest = Math.max(termBest, 7)
      }
    }

    if (termBest > 0) {
      matchedGroups++
      if (isDirect) directHits++
      score += termBest
    }
  }

  if (matchedGroups === 0) return score

  // Coverage multiplier: strongly reward matching most/all query concepts.
  const coverage = matchedGroups / groups.length
  if (groups.length >= 2) {
    score = Math.round(score * (0.45 + 0.85 * coverage))
    if (matchedGroups === groups.length) score += 25
    if (directHits === 0 && matchedGroups < Math.ceil(groups.length / 2)) {
      // Pure single weak synonym hit on a multi-word query shouldn't pollute top results.
      score = Math.round(score * 0.4)
    }
  }

  return score
}

export function searchCodeCatalog<T extends CodeCatalogTool>(
  tools: readonly T[],
  query?: string,
  limit?: number,
): Array<RankedCatalogMatch<T>> {
  const trimmed = query?.trim()
  if (!trimmed) {
    const all = tools.map((tool) => ({ tool, score: 1 }))
    return typeof limit === 'number' && limit > 0 ? all.slice(0, limit) : all
  }
  const scored: Array<RankedCatalogMatch<T> & { index: number }> = []
  for (let index = 0; index < tools.length; index++) {
    const tool = tools[index]!
    const score = scoreCodeCatalogTool(tool, trimmed)
    if (score > 0) scored.push({ tool, score, index })
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index)
  const limited = typeof limit === 'number' && limit > 0 ? scored.slice(0, limit) : scored
  return limited.map(({ tool, score }) => ({ tool, score }))
}

export function matchesCodeCatalogQuery(query?: string) {
  const trimmed = query?.trim()
  return (tool: CodeCatalogTool) => !trimmed || scoreCodeCatalogTool(tool, trimmed) > 0
}

const DEFERRED_TOOL_GROUPS: ReadonlyArray<{
  label: string
  names: readonly string[]
}> = [
  {
    label: 'Runtime',
    names: Object.keys(domainToolSearchTerms),
  },
  {
    label: 'Studio',
    names: [
      'studio_discover',
      'studio_threads',
      'studio_automations',
      'studio_browsers',
      'studio_ui',
      'studio_diagnostics',
      'studio_extensions',
      'settle_thread',
      'overview_sections',
      'dashboards',
      'brief',
      'bot_intelligence',
      'bot_mcp',
      'bot_ask',
      'room',
    ],
  },
  {
    label: 'Git/PR/Review',
    names: [
      'forge_work',
      'git_context',
      'code_review',
      'worktree_ops',
      'workspace_bundle',
      'pr_stack_merge',
      'second_model_review',
      'pipeline_ci',
      'pipeline_watch',
      'pull_request_watch',
      'checkpoint_rewind',
      'task_checkpoint',
    ],
  },
  {
    label: 'Docs/Media/Env',
    names: [
      'browser',
      'vision',
      'a2ui',
      'doc_extract',
      'dev_servers',
      'workspace_intel',
      'usage_telemetry',
      'context_control',
      'ui_flow',
      'desktop_cua',
    ],
  },
  {
    label: 'Search/Memory/Artifacts',
    names: [
      'semantic_search',
      'conversation_read',
      'dovo_help',
      'memory_write',
      'memory_delete',
      'artifact_list',
      'artifact_read',
      'artifact_create',
      'artifact_update',
      'artifact_comments',
    ],
  },
  {
    label: 'Subagents/Workflows',
    names: [
      'subagent_spawn',
      'subagent_spawn_many',
      'subagent_answer',
      'subagent_send',
      'subagent_cancel',
      'subagent_detach',
      'operation',
      'watch',
      'prepare_proposal',
      'workflow',
      'thread_prepare',
      'response_prepare',
      'automation_list',
      'automation_prepare',
      'linked_projects',
      'model_race',
      'thread_wait_barrier',
      'thread_grouping',
      'agent_widgets',
      'mdx_signals',
      'mcp_events',
    ],
  },
  {
    label: 'Devices/Terminals',
    names: [
      'device',
      'device_install',
      'device_deploy',
      'device_forward',
      'terminal_query',
      'terminal_rename',
      'terminal_close',
    ],
  },
]

const DEFERRED_TOOL_HINTS: Readonly<Record<string, string>> = {
  studio_threads:
    'command:{action:list/read/create/queue_add/steer/fork/handoff_prepare/settle/unsettle/detach}',
  studio_automations: 'command:{action:create/list/validate/run/draft/explain}',
  studio_browsers: 'command:{action:list/snapshot/upload/dialog/logs/batch}',
  studio_ui: 'command:{action:list/snapshot/theme-read}',
  studio_diagnostics: 'command:{action:health/activity}',
  studio_extensions: 'list/install',
  bot_intelligence: 'scorecard/world_state/rollup',
  bot_mcp: 'list/toggle/upsert',
  bot_ask: 'create/list/respond',
  room: 'list/read/post/claim/compare_and_set',
  forge_work: 'pr_summary/compare_revisions/prepare_pr/comment_reply/issues',
  git_context: 'summary/diff_file/list_hunks/stage_paths/discard_hunk/prepare_commit/prepare_push',
  pr_stack_merge: 'targetNumber+members',
  second_model_review: 'start/read',
  pipeline_ci: 'failed-logs/retry-failed',
  doc_extract: 'xlsx/pdf/rtf',
  workspace_intel:
    'env_doctor/visual_diff/blast_radius/daily_digest/session_brief/file_collisions/linked_pr_plan/propose_project_rule',
  workspace_bundle: 'create/inspect/transfer/materialize/release',
  context_control: 'inspect/compact/distill_thread/resume_recap',
  usage_telemetry: 'thread_spend/quota/model_scorecard',
  terminal_query: 'blocks/search/delta',
  code_review: 'list_findings/start/add_finding/prepare_publish',
  worktree_ops: 'list_worktrees/compare/cherry_pick_files/spawn_shared',
  dev_servers: 'list/wait_ready/logs_tail/stop',
  checkpoint_rewind: 'list/rewind',
  semantic_search: 'code/threads/memory/diffs',
  operation: 'read/list/wait/cancel/retry/evidence',
  watch: 'subscribe/list/wait/ack/unsubscribe',
  ui_flow: 'record/run/assert/compare/replay',
  desktop_cua: 'status/screenshot/click/type (opt-in)',
  prepare_proposal: 'mcp_server/bot/problem_report/guest_share',
  thread_prepare: 'draft thread review card (key+title+prompt)',
  response_prepare: 'reviewable reply/action card',
  subagent_spawn_many: 'children:[...]',
  subagent_detach: 'promote child to normal thread',
  thread_grouping: 'link/unlink/list_tree/groups',
  settle_thread: 'settle/unsettle (omit id for this thread after turn, or pass id)',
  overview_sections:
    'list/create_section/update_section/remove_section/move_section/apply_preset/reset',
  workflow: 'create/read/list/attach',
  linked_projects: 'list/projects/worktrees/add',
  device: 'screenshot/tap/swipe/key/text/reserve/release',
  device_deploy: 'start/status',
}

export type CompactToolsProfile = 'standard' | 'lazy'

/** Core `dovo_task` tools always advertised directly in standard compact mode.
 * Specialist tools (vision, browser, a2ui, studio_discover, pipeline_watch, pull_request_watch,
 * memory_write, task_checkpoint) remain searchable and callable via `code` discovery. */
export const compactCoreTools: ReadonlySet<string> = new Set([
  'code',
  'code_intel',
  'verify_run',
  'ask_question',
  'secure_input',
  'todos',
  'terminal_run',
  'terminal_read',
  'terminal_input',
  'subagent_spawn',
  'subagent_list',
  'subagent_read',
  'subagent_wait',
  'skill_read',
  'bot_item',
  'bot_suggest',
  'bot_wakeup',
  'bot_history',
  'propose_skill',
  'memory_list',
  'memory_read',
  'devices',
])

export const subagentCompactCoreTools: ReadonlySet<string> = new Set([
  'code',
  'code_intel',
  'verify_run',
  'ask_question',
  'todos',
  'terminal_run',
  'terminal_read',
  'terminal_input',
  'subagent_list',
  'subagent_read',
  'subagent_wait',
  'skill_read',
  'memory_list',
  'memory_read',
])

/**
 * Curated everyday tool set for harnesses that natively lazy-load MCP schemas (such as Antigravity
 * ACP): advertising these high-signal operational tools directly costs only ~15 bytes per bare name
 * in `<mcp_servers>`, while keeping specialized/rare tools cleanly deferred behind `dovo_task:code`.
 */
export const lazyHarnessCompactCoreTools: ReadonlySet<string> = new Set([
  ...compactCoreTools,
  'vision',
  'browser',
  'a2ui',
  'studio_discover',
  'pipeline_watch',
  'pull_request_watch',
  'memory_write',
  'task_checkpoint',
  'device',
  'device_deploy',
  'device_install',
  'device_forward',
  'studio_threads',
  'studio_automations',
  'studio_browsers',
  'studio_diagnostics',
  'studio_ui',
  'studio_extensions',
  'artifact_list',
  'artifact_read',
  'artifact_create',
  'artifact_update',
  'linked_projects',
  'subagent_spawn_many',
  'subagent_answer',
  'subagent_send',
  'subagent_cancel',
  'desktop_cua',
  'git_context',
  'forge_work',
  'pipeline_ci',
  'workspace_bundle',
  'dev_servers',
  'semantic_search',
])

export const subagentLazyCompactCoreTools: ReadonlySet<string> = new Set([
  ...subagentCompactCoreTools,
  'subagent_spawn',
  'memory_write',
  'devices',
  'device',
  'device_deploy',
  'device_install',
  'studio_discover',
  'studio_threads',
  'studio_diagnostics',
  'git_context',
  'forge_work',
  'linked_projects',
  'semantic_search',
])

export function compactCoreToolsForProfile(
  profile: CompactToolsProfile,
  isSubagent: boolean,
  director = false,
): ReadonlySet<string> {
  if (director)
    return new Set([...compactCoreToolsForProfile(profile, isSubagent), ...directorCoreTools])
  if (profile === 'lazy') {
    return isSubagent ? subagentLazyCompactCoreTools : lazyHarnessCompactCoreTools
  }
  return isSubagent ? subagentCompactCoreTools : compactCoreTools
}

export function formatDeferredToolsDirectory(deferred: readonly string[]): string {
  const remaining = new Set(deferred)
  const formatName = (name: string) =>
    DEFERRED_TOOL_HINTS[name] ? `${name}(${DEFERRED_TOOL_HINTS[name]})` : name
  const sections: string[] = []
  for (const group of DEFERRED_TOOL_GROUPS) {
    const present = group.names.filter((name) => remaining.delete(name))
    if (present.length) sections.push(`[${group.label}] ${present.map(formatName).join(', ')}`)
  }
  if (remaining.size) {
    sections.push(`[Other] ${[...remaining].map(formatName).join(', ')}`)
  }
  return sections.join(' | ')
}

/** Compact domain-only discovery contract for standard compact mode (~220 chars), avoiding
 * enumerating 50+ tool names twice across `serverInstructions` and `code.description`. */
export function formatCompactDiscoveryContract(deferred: readonly string[]): string {
  if (!deferred.length) return ''
  const remaining = new Set(deferred)
  const categories: string[] = []
  for (const group of DEFERRED_TOOL_GROUPS) {
    if (group.names.some((name) => remaining.delete(name))) {
      categories.push(group.label)
    }
  }
  if (remaining.size) categories.push('Other')
  return `Deferred dovo_task tools (${deferred.length} across ${categories.join(', ')}): discover via code -> tools.search({query:"...",action?:"...",source:"dovo"}) and call tools.dovo.NAME(args).`
}

/** Ultra-compact grouped list of deferred tool names (no argument hints) for system prompts on
 * lazy-loading MCP harnesses that strip tool descriptions from `<mcp_servers>`. */
export function formatCompactDeferredToolNames(deferred: readonly string[]): string {
  const remaining = new Set(deferred)
  const sections: string[] = []
  for (const group of DEFERRED_TOOL_GROUPS) {
    const present = group.names.filter((name) => remaining.delete(name))
    if (present.length) sections.push(`[${group.label}] ${present.join(', ')}`)
  }
  if (remaining.size) {
    sections.push(`[Other] ${[...remaining].join(', ')}`)
  }
  return sections.join(' | ')
}

/** Compute the compact prompt notice of deferred `dovo_task` tools for lazy-loading harnesses so
 * the model always knows every deferred tool exists without reading `code.json` first. */
export function lazyCompactDeferredToolsNotice(options: {
  isSubagent: boolean
  readOnly: boolean
  terminalsDisabled: boolean
  deviceHubEnabled: boolean
  artifactsEnabled: boolean
  linkedProjectsEnabled: boolean
  pipelineWatchingEnabled?: boolean
  memoryScopes: readonly string[]
  studioTools: {
    threads?: boolean
    automations?: boolean
    browsers?: boolean
    ui?: boolean
    diagnostics?: boolean
  }
}): string {
  const coreSet = compactCoreToolsForProfile('lazy', options.isSubagent)
  const deviceReadSet = new Set(['device'])
  const deviceWriteSet = new Set(['device_install', 'device_deploy', 'device_forward'])
  const artifactSet = new Set([
    'artifact_list',
    'artifact_read',
    'artifact_create',
    'artifact_update',
    'artifact_comments',
  ])
  const botMemoryOnly = new Set(['bot_mcp', 'bot_ask'])
  const hasBotMemory = options.memoryScopes.includes('bot')
  const deferred: string[] = []
  for (const group of DEFERRED_TOOL_GROUPS) {
    for (const name of group.names) {
      if (coreSet.has(name)) continue
      if (!options.deviceHubEnabled && (deviceReadSet.has(name) || deviceWriteSet.has(name)))
        continue
      if (options.readOnly && deviceWriteSet.has(name)) continue
      if (!options.artifactsEnabled && artifactSet.has(name)) continue
      if (options.readOnly && (name === 'artifact_create' || name === 'artifact_update')) continue
      if (options.readOnly && name === 'settle_thread') continue
      if (!options.linkedProjectsEnabled && name === 'linked_projects') continue
      if (options.terminalsDisabled && name.startsWith('terminal_')) continue
      if (!options.pipelineWatchingEnabled && name === 'pipeline_ci') continue
      if (name === 'memory_delete' && (options.readOnly || !options.memoryScopes.length)) continue
      if (botMemoryOnly.has(name) && !hasBotMemory) continue
      if (name === 'studio_threads' && !options.studioTools.threads) continue
      if (name === 'studio_automations' && !options.studioTools.automations) continue
      if (name === 'studio_browsers' && !options.studioTools.browsers) continue
      if (name === 'studio_ui' && !options.studioTools.ui) continue
      if (name === 'studio_diagnostics' && !options.studioTools.diagnostics) continue
      deferred.push(name)
    }
  }
  if (!deferred.length) return ''
  return `Deferred dovo_task tools (call via dovo_task code -> tools.dovo.NAME(args); inspect schemas with tools.search): ${formatCompactDeferredToolNames(deferred)}.`
}
