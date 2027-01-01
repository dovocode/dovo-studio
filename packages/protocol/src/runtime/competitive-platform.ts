import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

// ---------------------------------------------------------------------------
// #16/#17/#18/#20/#23 Navigation history, PR/Settings ⌘K, Multi-select, Non-Git folder, Linear multi-repo
// ---------------------------------------------------------------------------

export class NavigationHistoryStack<T = string> {
  private readonly items: T[] = []
  private cursor = -1
  private readonly maxSize: number

  constructor(maxSize = 64) {
    this.maxSize = Math.max(2, maxSize)
  }

  push(entry: T): void {
    if (this.cursor >= 0 && this.items[this.cursor] === entry) return
    this.items.splice(this.cursor + 1)
    this.items.push(entry)
    if (this.items.length > this.maxSize) {
      this.items.shift()
    }
    this.cursor = this.items.length - 1
  }

  canBack(): boolean {
    return this.cursor > 0
  }

  canForward(): boolean {
    return this.cursor >= 0 && this.cursor < this.items.length - 1
  }

  back(): T | undefined {
    if (!this.canBack()) return undefined
    this.cursor--
    return this.items[this.cursor]
  }

  forward(): T | undefined {
    if (!this.canForward()) return undefined
    this.cursor++
    return this.items[this.cursor]
  }

  current(): T | undefined {
    return this.cursor >= 0 ? this.items[this.cursor] : undefined
  }
}

export function parsePrSearchQuery(query: string): {
  number?: number
  repoSlug?: string
} | null {
  const trimmed = query.trim()
  const urlMatch = trimmed.match(
    /^https?:\/\/[^/]+\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull|merge_requests)\/(\d+)/i,
  )
  if (urlMatch) {
    return { repoSlug: urlMatch[1]!.toLowerCase(), number: Number(urlMatch[2]) }
  }
  const slugMatch = trimmed.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)[#!](\d+)$/)
  if (slugMatch) {
    return { repoSlug: slugMatch[1]!.toLowerCase(), number: Number(slugMatch[2]) }
  }
  const numMatch = trimmed.match(/^[#!]?(\d{1,7})$/)
  if (numMatch) {
    return { number: Number(numMatch[1]) }
  }
  return null
}

export const nonGitFolderActionSchema = Schema.Literals([
  'no_tracking',
  'init_local_git',
  'create_private_github',
])
export type NonGitFolderAction = Schema.Schema.Type<typeof nonGitFolderActionSchema>

export const linearWorkspacePlanSchema = mutableStruct({
  issueKey: maxValue(minValue(Schema.String, 1), 64),
  issueTitle: maxValue(minValue(Schema.String, 1), 300),
  repositoryIds: mutableArray(maxValue(minValue(Schema.String, 1), 160)),
  branchName: maxValue(minValue(Schema.String, 1), 200),
})
export type LinearWorkspacePlan = Schema.Schema.Type<typeof linearWorkspacePlanSchema>

// ---------------------------------------------------------------------------
// #24/#25/#26/#27/#28 Diff switcher, Terminal buffer export, HTML artifact search/comment, CR paste guard
// ---------------------------------------------------------------------------

export const singleFileDiffModeSchema = Schema.Literals(['all', 'unstaged', 'staged'])
export type SingleFileDiffMode = Schema.Schema.Type<typeof singleFileDiffModeSchema>

export const terminalBufferExportSchema = mutableStruct({
  terminalId: maxValue(minValue(Schema.String, 1), 200),
  title: maxValue(minValue(Schema.String, 1), 256),
  lines: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  text: Schema.String,
  truncated: Schema.Boolean,
  exportedAt: isoDateTime(Schema.String),
})
export type TerminalBufferExport = Schema.Schema.Type<typeof terminalBufferExportSchema>

export const htmlArtifactAnnotationSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  artifactId: maxValue(minValue(Schema.String, 1), 160),
  selectedText: maxValue(minValue(Schema.String, 1), 2000),
  selectorHint: Schema.optional(maxValue(Schema.String, 400)),
  comment: maxValue(minValue(Schema.String, 1), 2000),
  createdAt: isoDateTime(Schema.String),
})
export type HtmlArtifactAnnotation = Schema.Schema.Type<typeof htmlArtifactAnnotationSchema>

export function searchHtmlArtifactText(
  plainText: string,
  query: string,
): Array<{ index: number; length: number; snippet: string }> {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const lower = plainText.toLowerCase()
  const matches: Array<{ index: number; length: number; snippet: string }> = []
  let pos = 0
  while (matches.length < 200) {
    const found = lower.indexOf(needle, pos)
    if (found < 0) break
    const start = Math.max(0, found - 30)
    const end = Math.min(plainText.length, found + needle.length + 30)
    matches.push({ index: found, length: needle.length, snippet: plainText.slice(start, end) })
    pos = found + needle.length
  }
  return matches
}

const pasteLineBreak = /\r\n|[\r\n]/g

export function normalizeSingleLinePaste(text: string): string {
  return text.replace(pasteLineBreak, ' ')
}

/** #28 (GHSA-4hwh-wx3w-3fqg): Treat carriage returns (\r) and newlines (\n) as line endings in paste protection. */
export function classifyTerminalPasteRisk(
  text: string,
  bracketedPasteEnabled: boolean,
): { needsConfirmation: boolean; reason?: string; lineCount: number } {
  const lineCount = text.split(pasteLineBreak).length
  if (!bracketedPasteEnabled && lineCount > 1) {
    return {
      needsConfirmation: true,
      reason: 'Paste contains newline or carriage return characters without bracketed paste mode.',
      lineCount,
    }
  }
  if (lineCount > 25) {
    return {
      needsConfirmation: true,
      reason: `Large multi-line paste (${lineCount} lines).`,
      lineCount,
    }
  }
  return { needsConfirmation: false, lineCount }
}

// ---------------------------------------------------------------------------
// #29 Browser Workspace WebMCP & #30 Cursor-gliding highlight clips
// ---------------------------------------------------------------------------

export const webMcpToolSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 160),
  description: maxValue(Schema.String, 1000),
  pageOrigin: maxValue(minValue(Schema.String, 1), 300),
  readOnlyHint: Schema.optional(Schema.Boolean),
  destructiveHint: Schema.optional(Schema.Boolean),
  inputSchemaJson: Schema.optional(maxValue(Schema.String, 16_000)),
})
export type WebMcpTool = Schema.Schema.Type<typeof webMcpToolSchema>

export function classifyWebMcpRisk(tool: WebMcpTool): {
  requiresApproval: boolean
  untrustedOrigin: string
  risk: 'low' | 'elevated' | 'high'
} {
  if (tool.destructiveHint) {
    return { requiresApproval: true, untrustedOrigin: tool.pageOrigin, risk: 'high' }
  }
  if (tool.readOnlyHint === true) {
    return { requiresApproval: false, untrustedOrigin: tool.pageOrigin, risk: 'low' }
  }
  return { requiresApproval: true, untrustedOrigin: tool.pageOrigin, risk: 'elevated' }
}

export interface BrowserRecordingKeyframe {
  timestampMs: number
  x: number
  y: number
  action: 'move' | 'click' | 'type' | 'scroll' | 'idle'
}

export function buildHighlightRecordingPlan(
  keyframes: readonly BrowserRecordingKeyframe[],
  idleThresholdMs = 1500,
): {
  clips: Array<{ startMs: number; endMs: number }>
  glidePoints: Array<{ atMs: number; x: number; y: number }>
} {
  if (keyframes.length === 0) return { clips: [], glidePoints: [] }
  const sorted = [...keyframes].sort((a, b) => a.timestampMs - b.timestampMs)
  const clips: Array<{ startMs: number; endMs: number }> = []
  let clipStart = sorted[0]!.timestampMs
  let prevTime = sorted[0]!.timestampMs
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!
    if (cur.timestampMs - prevTime > idleThresholdMs) {
      clips.push({ startMs: clipStart, endMs: prevTime + 300 })
      clipStart = Math.max(0, cur.timestampMs - 200)
    }
    prevTime = cur.timestampMs
  }
  clips.push({ startMs: clipStart, endMs: prevTime + 300 })

  const glidePoints: Array<{ atMs: number; x: number; y: number }> = []
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]!
    glidePoints.push({ atMs: cur.timestampMs, x: cur.x, y: cur.y })
    const next = sorted[i + 1]
    if (next && next.timestampMs - cur.timestampMs <= idleThresholdMs) {
      const midAt = Math.round((cur.timestampMs + next.timestampMs) / 2)
      glidePoints.push({
        atMs: midAt,
        x: Math.round((cur.x + next.x) / 2),
        y: Math.round((cur.y + next.y) / 2),
      })
    }
  }
  return { clips, glidePoints }
}

// ---------------------------------------------------------------------------
// #45 MCP Pooling, #46 Lazy Subdir Instructions, #47 ACP Upgrades, #49 models.dev,
// #50 Hooks, #52 Plugin Supply-Chain Allowlist
// ---------------------------------------------------------------------------

export const mcpPoolConfigSchema = mutableStruct({
  serverId: maxValue(minValue(Schema.String, 1), 160),
  url: maxValue(minValue(Schema.String, 1), 1024),
  pool: Schema.Boolean,
  statefulSession: Schema.optional(Schema.Boolean),
})
export type McpPoolConfig = Schema.Schema.Type<typeof mcpPoolConfigSchema>

export function computeMcpPoolKey(input: {
  url: string
  authFingerprint: string
  pool: boolean
  statefulSession?: boolean
  threadId: string
}): string {
  if (!input.pool || input.statefulSession) {
    return `isolated:${input.threadId}:${input.url}:${input.authFingerprint}`
  }
  return `pooled:${input.url}:${input.authFingerprint}`
}

/** #46: Cache-preserving lazy subdirectory instruction tracker (never reloads ancestors or duplicates). */
export class SubdirInstructionTracker {
  private readonly delivered = new Set<string>()

  constructor(alreadyLoadedAncestorPaths: readonly string[] = []) {
    for (const p of alreadyLoadedAncestorPaths) this.delivered.add(p)
  }

  claimNewInstructions(
    candidates: readonly { path: string; content: string }[],
  ): Array<{ path: string; content: string }> {
    const fresh: Array<{ path: string; content: string }> = []
    for (const c of candidates) {
      if (this.delivered.has(c.path)) continue
      this.delivered.add(c.path)
      fresh.push(c)
    }
    return fresh
  }

  hasDelivered(path: string): boolean {
    return this.delivered.has(path)
  }
}

export function formatSubdirInstructionBlock(
  entries: readonly { path: string; content: string }[],
): string {
  if (entries.length === 0) return ''
  return entries
    .map(
      (e) =>
        `<directory-instructions path="${e.path}">\n${e.content.trim()}\n</directory-instructions>`,
    )
    .join('\n\n')
}

export const acpSessionForkRequestSchema = mutableStruct({
  sourceSessionId: maxValue(minValue(Schema.String, 1), 160),
  atTurnId: Schema.optional(maxValue(Schema.String, 160)),
  workingDirectory: maxValue(minValue(Schema.String, 1), 4096),
})
export type AcpSessionForkRequest = Schema.Schema.Type<typeof acpSessionForkRequestSchema>

export const acpActiveRunInfoSchema = mutableStruct({
  sessionId: maxValue(minValue(Schema.String, 1), 160),
  activeRunId: Schema.NullOr(Schema.String),
  startedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type AcpActiveRunInfo = Schema.Schema.Type<typeof acpActiveRunInfoSchema>

/** #47 (Goose #13435): Treat every header in ACP mcpServers configs as secret when serializing diagnostics. */
export function redactAcpMcpHeaders(
  headers: ReadonlyArray<{ name: string; value: string }>,
): Array<{ name: string; value: string }> {
  return headers.map((h) => ({ name: h.name, value: '[REDACTED]' }))
}

export const modelsDevEntrySchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  provider: maxValue(minValue(Schema.String, 1), 64),
  canonicalModel: maxValue(minValue(Schema.String, 1), 160),
  contextWindow: Schema.Int.check(Schema.isGreaterThan(0)),
  maxOutputTokens: Schema.Int.check(Schema.isGreaterThan(0)),
  inputCostPerMillionUsd: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  outputCostPerMillionUsd: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  supportsVision: Schema.Boolean,
  supportsReasoning: Schema.Boolean,
  supportsTools: Schema.Boolean,
})
export type ModelsDevEntry = Schema.Schema.Type<typeof modelsDevEntrySchema>

export const managedHookEntrySchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  source: Schema.Literals(['project', 'user', 'plugin']),
  sourcePath: maxValue(minValue(Schema.String, 1), 1024),
  event: Schema.Literals(['SessionStart', 'PreToolUse', 'PostToolUse', 'Permission', 'Stop']),
  command: maxValue(minValue(Schema.String, 1), 2000),
  async: Schema.Boolean,
  enabled: Schema.Boolean,
})
export type ManagedHookEntry = Schema.Schema.Type<typeof managedHookEntrySchema>

export function evaluateAsyncHookExit(input: {
  exitCode: number
  stderr: string
  stdout: string
}): { notifyUser: boolean; sendToAgent: boolean; message?: string } {
  if (input.exitCode === 0) return { notifyUser: false, sendToAgent: false }
  const detail = (input.stderr || input.stdout).trim() || `Hook exited with code ${input.exitCode}`
  if (input.exitCode === 2) {
    return { notifyUser: true, sendToAgent: true, message: detail }
  }
  return { notifyUser: true, sendToAgent: false, message: detail }
}

export const pluginSourcePolicySchema = mutableStruct({
  allow: mutableArray(maxValue(Schema.String, 400)),
  deny: mutableArray(maxValue(Schema.String, 400)),
})
export type PluginSourcePolicy = Schema.Schema.Type<typeof pluginSourcePolicySchema>

/** #52 (OpenCode #69172): Resolve npm aliases and require exact allow rules for Git/URL plugins. */
export function evaluatePluginSourcePolicy(
  rawSpec: string,
  policy: PluginSourcePolicy,
): { allowed: boolean; resolvedSpec: string; reason?: string } {
  const trimmed = rawSpec.trim()
  if (!trimmed) {
    return { allowed: false, resolvedSpec: '', reason: 'Empty plugin specifier.' }
  }
  const aliasMatch = trimmed.match(/^[^@]+@npm:(.+)$/)
  const resolved = aliasMatch ? aliasMatch[1]!.trim() : trimmed
  const isGitOrUrl = /^(?:github:|gitlab:|bitbucket:|git\+|https?:\/\/|ssh:\/\/|file:)/i.test(
    resolved,
  )

  const hasWildcardDeny = policy.deny.includes('*')
  const matchesRule = (rule: string) => {
    if (rule === resolved) return true
    if (isGitOrUrl) return false // Wildcards never match Git/URL sources.
    if (rule === '*') return true
    if (rule.endsWith('*')) return resolved.startsWith(rule.slice(0, -1))
    return false
  }

  if (policy.allow.some(matchesRule)) {
    return { allowed: true, resolvedSpec: resolved }
  }
  if (policy.deny.some(matchesRule) || (isGitOrUrl && hasWildcardDeny)) {
    return {
      allowed: false,
      resolvedSpec: resolved,
      reason: isGitOrUrl
        ? `Git/URL plugin "${resolved}" requires an exact allow rule.`
        : `Plugin "${resolved}" is blocked by plugin.use policy.`,
    }
  }
  return { allowed: true, resolvedSpec: resolved }
}

// ---------------------------------------------------------------------------
// #53 Adaptive CI Poll, #54 Carried Turns, #55 Safe Git Refs, #57 Security, #58 Local OTLP
// ---------------------------------------------------------------------------

export function computeAdaptiveCiPollIntervalMs(input: {
  checksRunning: boolean
  recentlyChangedOrSwitched: boolean
}): number {
  if (input.recentlyChangedOrSwitched) return 60_000
  if (input.checksRunning) return 120_000
  return 600_000
}

export const carriedTurnStateSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 160),
  runId: maxValue(minValue(Schema.String, 1), 160),
  status: Schema.Literals(['working', 'completed', 'failed']),
  lastEventId: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  storedAnswer: Schema.optional(maxValue(Schema.String, 64_000)),
  updatedAt: isoDateTime(Schema.String),
})
export type CarriedTurnState = Schema.Schema.Type<typeof carriedTurnStateSchema>

/** #55 (Zed #68119/#68123): Reject git branch/revision names starting with '-' to prevent option injection. */
export function isSafeGitRefName(ref: string): boolean {
  const trimmed = ref.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('-')) return false
  if (/\s|\.\.|~|\^|:|\?|\[|\\|\0/.test(trimmed)) return false
  return true
}

export const mtlsClientCertConfigSchema = mutableStruct({
  enabled: Schema.Boolean,
  certPath: maxValue(Schema.String, 1024),
  keyPath: maxValue(Schema.String, 1024),
  passphraseSecretRef: Schema.optional(maxValue(Schema.String, 256)),
})
export type MtlsClientCertConfig = Schema.Schema.Type<typeof mtlsClientCertConfigSchema>

export const osSandboxFilesystemPolicySchema = mutableStruct({
  darwin: mutableArray(maxValue(Schema.String, 512)),
  linux: mutableArray(maxValue(Schema.String, 512)),
  win32: mutableArray(maxValue(Schema.String, 512)),
})
export type OsSandboxFilesystemPolicy = Schema.Schema.Type<typeof osSandboxFilesystemPolicySchema>

export const codeModeSecurityConfigSchema = mutableStruct({
  disableV8Jit: Schema.Boolean,
})
export type CodeModeSecurityConfig = Schema.Schema.Type<typeof codeModeSecurityConfigSchema>

/** #57 (vibe-kanban GHSA-6x2m-grfc-8m6f): Validate local/LAN/VPN Host header while keeping HTTP LAN/VPN working. */
export function validateLocalHostHeader(
  hostHeader: string | undefined,
  allowedHosts: readonly string[] = [],
): boolean {
  if (!hostHeader) return false
  const cleaned = hostHeader.trim().toLowerCase()
  if (!cleaned || /[\s/@\\]/.test(cleaned)) return false
  const hostname = cleaned.startsWith('[')
    ? cleaned.slice(1, cleaned.indexOf(']'))
    : cleaned.split(':')[0]!
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return true
  // Private RFC1918, CGNAT (Tailscale/NetBird 100.64.0.0/10), mDNS .local, and explicit allowed hosts.
  if (
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.ts.net') ||
    hostname.endsWith('.netbird.cloud')
  ) {
    return true
  }
  return allowedHosts.some((h) => h.toLowerCase() === hostname)
}

export const otlpExportConfigSchema = mutableStruct({
  enabled: Schema.Boolean,
  endpointUrl: maxValue(Schema.String, 1024),
  source: Schema.Literals(['settings', 'env']),
  includeTokenUsage: Schema.Boolean,
  includeToolLatencies: Schema.Boolean,
  includePluginErrors: Schema.Boolean,
})
export type OtlpExportConfig = Schema.Schema.Type<typeof otlpExportConfigSchema>

export const otlpSpanSchema = mutableStruct({
  traceId: maxValue(minValue(Schema.String, 1), 64),
  spanId: maxValue(minValue(Schema.String, 1), 32),
  name: maxValue(minValue(Schema.String, 1), 200),
  canonicalModel: Schema.optional(maxValue(Schema.String, 160)),
  durationMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  costUsd: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  contextWindowSize: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  error: Schema.optional(maxValue(Schema.String, 1000)),
  timestampIso: isoDateTime(Schema.String),
})
export type OtlpSpan = Schema.Schema.Type<typeof otlpSpanSchema>
