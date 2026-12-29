import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(Schema.String, 500)

export const bugCapsuleConsoleEntrySchema = mutableStruct({
  level: Schema.Literals(['log', 'info', 'warn', 'error']),
  message: maxValue(Schema.String, 4000),
  timestamp: isoDateTime(Schema.String),
  source: Schema.optional(shortText),
})
export type BugCapsuleConsoleEntry = Schema.Schema.Type<typeof bugCapsuleConsoleEntrySchema>

export const bugCapsuleNetworkEntrySchema = mutableStruct({
  method: maxValue(minValue(Schema.String, 1), 16),
  url: maxValue(Schema.String, 2000),
  status: Schema.Number.pipe(Schema.check(Schema.isInt())),
  durationMs: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  headers: Schema.Record(Schema.String, maxValue(Schema.String, 500)),
  failed: Schema.Boolean,
  errorText: Schema.optional(shortText),
})
export type BugCapsuleNetworkEntry = Schema.Schema.Type<typeof bugCapsuleNetworkEntrySchema>

export const bugCapsuleSchema = mutableStruct({
  id,
  createdAt: isoDateTime(Schema.String),
  taskId: Schema.optional(id),
  url: maxValue(Schema.String, 2000),
  viewport: mutableStruct({
    width: Schema.Number.pipe(Schema.check(Schema.isInt())),
    height: Schema.Number.pipe(Schema.check(Schema.isInt())),
  }),
  domSnippet: maxValue(Schema.String, 16000),
  consoleEntries: maxValue(mutableArray(bugCapsuleConsoleEntrySchema), 100),
  networkEntries: maxValue(mutableArray(bugCapsuleNetworkEntrySchema), 100),
  devServerStderrTail: maxValue(Schema.String, 16000),
  screenshotRef: Schema.optional(shortText),
  redactedFieldCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
})
export type BugCapsule = Schema.Schema.Type<typeof bugCapsuleSchema>

export const visualLayoutAuditViewportSchema = mutableStruct({
  name: Schema.Literals(['desktop', 'tablet', 'mobile']),
  width: Schema.Number.pipe(Schema.check(Schema.isInt())),
  height: Schema.Number.pipe(Schema.check(Schema.isInt())),
  theme: Schema.Literals(['light', 'dark']),
  hasHorizontalOverflow: Schema.Boolean,
  clippedElementCount: Schema.Number.pipe(Schema.check(Schema.isInt())),
  overlappingTapTargetCount: Schema.Number.pipe(Schema.check(Schema.isInt())),
  contrastViolationCount: Schema.Number.pipe(Schema.check(Schema.isInt())),
  passed: Schema.Boolean,
  findings: maxValue(mutableArray(shortText), 32),
})
export type VisualLayoutAuditViewport = Schema.Schema.Type<typeof visualLayoutAuditViewportSchema>

export const visualLayoutAuditReportSchema = mutableStruct({
  url: maxValue(Schema.String, 2000),
  auditedAt: isoDateTime(Schema.String),
  passed: Schema.Boolean,
  viewports: maxValue(mutableArray(visualLayoutAuditViewportSchema), 12),
})
export type VisualLayoutAuditReport = Schema.Schema.Type<typeof visualLayoutAuditReportSchema>

const SENSITIVE_HEADER_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|api-key|apikey|token|password|secret)$/i

/** Strip authorization, cookie, token, and password headers before persisting a Bug Capsule. */
export function redactBugCapsuleHeaders(headers: Readonly<Record<string, string>>): {
  headers: Record<string, string>
  redactedCount: number
} {
  const out: Record<string, string> = {}
  let redactedCount = 0
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_PATTERN.test(key.trim()) || /bearer\s+\S+/i.test(value)) {
      out[key] = '[REDACTED]'
      redactedCount += 1
    } else {
      out[key] = value
    }
  }
  return { headers: out, redactedCount }
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)

export const bugCapsuleToolInputSchema = strictStruct({
  action: Schema.Literals(['capture', 'list', 'read', 'layout_audit', 'meta_studio_report']),
  capsuleId: Schema.optional(id),
  url: Schema.optional(toolShortText),
  taskId: Schema.optional(id),
  summary: Schema.optional(toolShortText),
  includeDevServerLogs: Schema.optional(Schema.Boolean),
})
export type BugCapsuleToolInput = Schema.Schema.Type<typeof bugCapsuleToolInputSchema>
