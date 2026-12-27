import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

/** Semantic risk class for tool/browser/command approvals.
 * Non-ordinary classes NEVER inherit an "Always allow" or session grant granted on `ordinary`. */
export const approvalActionKindSchema = Schema.Literals([
  'payment',
  'credentials',
  'delete',
  'external-send',
  'ordinary',
])
export type ApprovalActionKind = Schema.Schema.Type<typeof approvalActionKindSchema>

export const approvalDisplayRowSchema = mutableStruct({
  label: maxValue(minValue(Schema.String, 1), 120),
  value: maxValue(Schema.String, 1000),
  sensitive: Schema.optional(Schema.Boolean),
})
export type ApprovalDisplayRow = Schema.Schema.Type<typeof approvalDisplayRowSchema>

export const activeSessionGrantSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  toolPattern: maxValue(minValue(Schema.String, 1), 240),
  actionKind: approvalActionKindSchema,
  label: maxValue(minValue(Schema.String, 1), 240),
  grantedAt: isoDateTime(Schema.String),
  expiresAt: Schema.optional(isoDateTime(Schema.String)),
})
export type ActiveSessionGrant = Schema.Schema.Type<typeof activeSessionGrantSchema>

export interface ActionClassificationInput {
  toolName: string
  argFieldNames?: readonly string[]
  buttonLabel?: string
  urlPath?: string
  httpMethod?: string
  command?: string
}

const PAYMENT_RE =
  /\b(pay|payment|checkout|charge|billing|invoice|refund|payout|purchase|subscribe|stripe|paypal|wire[\s_-]?transfer|place[\s_-]?order|buy[\s_-]?now)\b/i
const CREDENTIALS_RE =
  /\b(password|passwd|secret|token|api[\s_-]?key|private[\s_-]?key|oauth|login|sign[\s_-]?in|ssh[\s_-]?key|totp|mfa|keychain|vault|credential|auth[\s_-]?header)\b/i
const RAW_COMMAND_DELETE_RE =
  /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|-[a-z]*r[a-z]*\s+-[a-z]*f[a-z]*|-[a-z]*f[a-z]*\s+-[a-z]*r[a-z]*)\b|\bgit\s+(?:push\b[^|;&\n]*(?:--force(?:-with-lease)?|\s-f(?:\s|$))|reset\s+--hard\b|clean\s+-[a-z]*f[a-z]*)|\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i
const DELETE_RE =
  /\b(delete|destroy|remove|drop|purge|wipe|revoke|terminate|rm\s+(?:rf|fr)|force[\s_-]?push|reset[\s_-]?hard|uninstall|truncate|erase)\b/i
const EXTERNAL_SEND_RE =
  /\b(send[\s_-]?mail|send[\s_-]?email|email[\s_-]?send|post[\s_-]?message|send[\s_-]?message|publish|broadcast|tweet|dm|slack[\s_-]?post|telegram[\s_-]?send|whatsapp[\s_-]?send|submit[\s_-]?comment|create[\s_-]?comment|merge[\s_-]?pr|webhook[\s_-]?post)\b/i

function normalizeForTokenMatch(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-./:]+/g, ' ')
}

/** Classify an approval purely from structured metadata (tool name, arg field names,
 * button label, URL path, HTTP method, structured command) — intentionally NEVER inspecting
 * untrusted chat body text so it cannot spoof or downgrade risk classification. */
export function classifyApprovalActionKind(input: ActionClassificationInput): ApprovalActionKind {
  const tokens: string[] = [input.toolName]
  if (input.buttonLabel) tokens.push(input.buttonLabel)
  if (input.urlPath) tokens.push(input.urlPath)
  if (input.argFieldNames?.length) tokens.push(input.argFieldNames.join(' '))
  if (input.command) tokens.push(input.command)
  const rawCommandText = [input.toolName, input.command ?? ''].join(' ')
  const haystack = normalizeForTokenMatch(tokens.join(' '))

  if (PAYMENT_RE.test(haystack)) return 'payment'
  if (CREDENTIALS_RE.test(haystack)) return 'credentials'
  if (
    RAW_COMMAND_DELETE_RE.test(rawCommandText) ||
    DELETE_RE.test(haystack) ||
    (input.httpMethod && input.httpMethod.trim().toUpperCase() === 'DELETE')
  ) {
    return 'delete'
  }
  if (EXTERNAL_SEND_RE.test(haystack)) return 'external-send'
  return 'ordinary'
}

/** Classify an approval from its title and structured detail JSON (extracting command, URL,
 * HTTP method, and argument keys when present) with safe fallback to title-only classification. */
export function classifyApprovalFromDetail(title: string, detail: string): ApprovalActionKind {
  const baseInput: ActionClassificationInput = { toolName: title }
  try {
    const parsed = JSON.parse(detail) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      const command =
        typeof record.command === 'string'
          ? record.command
          : typeof record.cmd === 'string'
            ? record.cmd
            : undefined
      const urlPath =
        typeof record.url === 'string'
          ? record.url
          : typeof record.urlPath === 'string'
            ? record.urlPath
            : undefined
      const httpMethod =
        typeof record.httpMethod === 'string'
          ? record.httpMethod
          : typeof record.method === 'string'
            ? record.method
            : undefined
      return classifyApprovalActionKind({
        ...baseInput,
        argFieldNames: Object.keys(record),
        command,
        urlPath,
        httpMethod,
      })
    }
  } catch {
    // Detail is plain text (for example a shell command preview); test raw destructive flags too.
    if (RAW_COMMAND_DELETE_RE.test(detail)) return 'delete'
  }
  return classifyApprovalActionKind(baseInput)
}

/** Strict safety invariant: an "Always allow" or session grant on `ordinary` actions
 * NEVER covers `payment`, `credentials`, `delete`, or `external-send`.
 * High-risk kinds require an exact matching kind (and by default `payment`/`credentials`
 * should stay allow-once unless explicitly scoped). */
export function canGrantCoverAction(
  grantKind: ApprovalActionKind,
  actionKind: ApprovalActionKind,
): boolean {
  if (actionKind === 'ordinary') return grantKind === 'ordinary'
  if (grantKind === 'ordinary') return false
  return grantKind === actionKind
}

/** Whether a classified action is eligible for "Always allow" / persistent session grants. */
export function allowsPersistentGrant(actionKind: ApprovalActionKind): boolean {
  return actionKind === 'ordinary'
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase())
}

function formatScalarValue(value: unknown, maxLen = 280): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed || '(empty)'
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return '(none)'
    const preview = value.slice(0, 4).map((v) => formatScalarValue(v, 60))
    return value.length > 4
      ? `${preview.join(', ')} (+${value.length - 4} more)`
      : preview.join(', ')
  }
  const keys = Object.keys(value as Record<string, unknown>)
  return keys.length === 0 ? '{}' : `${keys.length} fields (${keys.slice(0, 4).join(', ')})`
}

/** Render tool arguments into readable human key/value rows instead of raw JSON blobs. */
export function formatHumanReadableApproval(
  toolName: string,
  args: Record<string, unknown> | undefined,
  options?: { buttonLabel?: string; urlPath?: string; httpMethod?: string },
): {
  actionKind: ApprovalActionKind
  summary: string
  rows: ApprovalDisplayRow[]
} {
  const entries = args ? Object.entries(args) : []
  const command =
    typeof args?.command === 'string'
      ? args.command
      : typeof args?.cmd === 'string'
        ? args.cmd
        : undefined
  const actionKind = classifyApprovalActionKind({
    toolName,
    argFieldNames: entries.map(([k]) => k),
    buttonLabel: options?.buttonLabel,
    urlPath: options?.urlPath,
    httpMethod: options?.httpMethod,
    command,
  })
  const rows: ApprovalDisplayRow[] = []
  if (options?.buttonLabel) {
    rows.push({ label: 'Action', value: options.buttonLabel })
  }
  if (options?.urlPath) {
    rows.push({
      label: options.httpMethod ? `${options.httpMethod.toUpperCase()} target` : 'Target',
      value: options.urlPath,
    })
  }
  for (const [key, value] of entries.slice(0, 12)) {
    const sensitive = CREDENTIALS_RE.test(normalizeForTokenMatch(key))
    rows.push({
      label: humanizeKey(key),
      value: sensitive ? '•••••••• (redacted)' : formatScalarValue(value),
      sensitive: sensitive || undefined,
    })
  }
  const readableTool = humanizeKey(toolName.replace(/^mcp__[^_]+__/, ''))
  const kindPrefix =
    actionKind === 'payment'
      ? 'Payment action: '
      : actionKind === 'credentials'
        ? 'Credential action: '
        : actionKind === 'delete'
          ? 'Destructive action: '
          : actionKind === 'external-send'
            ? 'External message: '
            : ''
  return {
    actionKind,
    summary: `${kindPrefix}${readableTool}`,
    rows,
  }
}

export const sessionGrantsResponseSchema = mutableStruct({
  grants: mutableArray(activeSessionGrantSchema),
})
