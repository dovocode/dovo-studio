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
const shortText = maxValue(minValue(Schema.String, 1), 300)

export const capabilityRiskTierSchema = Schema.Literals(['low', 'medium', 'high'])
export type CapabilityRiskTier = Schema.Schema.Type<typeof capabilityRiskTierSchema>

export const capabilityActionKindSchema = Schema.Literals([
  'file_edit',
  'command',
  'network',
  'tool',
  'git_push',
  'db_migration',
  'secret_access',
  'deploy',
  'external_send',
])
export type CapabilityActionKind = Schema.Schema.Type<typeof capabilityActionKindSchema>

export const HARD_PROMPT_ACTION_KINDS: ReadonlySet<CapabilityActionKind> = new Set([
  'git_push',
  'db_migration',
  'secret_access',
  'deploy',
  'external_send',
])

export const capabilityLeaseScopeSchema = mutableStruct({
  pathGlobs: Schema.optional(maxValue(mutableArray(shortText), 32)),
  commandPrefixes: Schema.optional(maxValue(mutableArray(shortText), 32)),
  domains: Schema.optional(maxValue(mutableArray(shortText), 32)),
  toolNames: Schema.optional(maxValue(mutableArray(shortText), 32)),
  maxRiskTier: capabilityRiskTierSchema,
})
export type CapabilityLeaseScope = Schema.Schema.Type<typeof capabilityLeaseScopeSchema>

export const capabilityLeaseSchema = mutableStruct({
  id,
  label: shortText,
  taskId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  scope: capabilityLeaseScopeSchema,
  createdAt: isoDateTime(Schema.String),
  expiresAt: isoDateTime(Schema.String),
  revokedAt: Schema.optional(isoDateTime(Schema.String)),
  grantedByDeviceId: Schema.optional(id),
  usageCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
})
export type CapabilityLease = Schema.Schema.Type<typeof capabilityLeaseSchema>

export type CapabilityActionRequest = {
  kind: CapabilityActionKind
  path?: string
  command?: string
  domain?: string
  toolName?: string
  taskId?: string
  repositoryId?: string
}

export type CapabilityLeaseDecision = {
  allowed: boolean
  leaseId?: string
  riskTier: CapabilityRiskTier
  reason: string
}

const RISK_ORDER: Record<CapabilityRiskTier, number> = { low: 0, medium: 1, high: 2 }

export function scoreCapabilityActionRisk(request: CapabilityActionRequest): CapabilityRiskTier {
  if (HARD_PROMPT_ACTION_KINDS.has(request.kind)) return 'high'
  if (request.kind === 'command') {
    const cmd = (request.command ?? '').trim().toLowerCase()
    if (
      /\b(git\s+push|rm\s+-rf|drop\s+table|prisma\s+migrate\s+deploy|kubectl\s+apply|terraform\s+apply)\b/.test(
        cmd,
      )
    ) {
      return 'high'
    }
    if (/^(pnpm|npm|vitest|vp|pytest|cargo|go)\s+(test|typecheck|check|lint|build)\b/.test(cmd)) {
      return 'low'
    }
    return 'medium'
  }
  if (request.kind === 'file_edit') {
    const p = (request.path ?? '').toLowerCase()
    if (/(^|\/)(\.env|secrets|migrations\/|auth\/|policy\/)/.test(p)) return 'high'
    return 'low'
  }
  return 'medium'
}

export function matchesSimpleGlob(pattern: string, target: string): boolean {
  const normPattern = pattern.trim().replace(/\\/g, '/')
  const normTarget = target.trim().replace(/\\/g, '/')
  if (!normPattern || !normTarget) return false
  const escaped = normPattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE_STAR::/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`).test(normTarget)
}

/** Pure capability lease evaluator mirroring the Lean 4 CapabilityLeases model. */
export function evaluateCapabilityLeases(
  leases: readonly CapabilityLease[],
  request: CapabilityActionRequest,
  nowMs: number,
): CapabilityLeaseDecision {
  const riskTier = scoreCapabilityActionRisk(request)
  if (HARD_PROMPT_ACTION_KINDS.has(request.kind) || riskTier === 'high') {
    return {
      allowed: false,
      riskTier: 'high',
      reason: 'High-risk action always requires explicit human approval.',
    }
  }

  for (const lease of leases) {
    if (lease.revokedAt) continue
    const expiresMs = Date.parse(lease.expiresAt)
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) continue
    if (lease.taskId && request.taskId && lease.taskId !== request.taskId) continue
    if (lease.repositoryId && request.repositoryId && lease.repositoryId !== request.repositoryId) {
      continue
    }
    if (RISK_ORDER[riskTier] > RISK_ORDER[lease.scope.maxRiskTier]) continue

    if (request.kind === 'file_edit') {
      const globs = lease.scope.pathGlobs ?? []
      if (request.path && globs.some((glob) => matchesSimpleGlob(glob, request.path!))) {
        return {
          allowed: true,
          leaseId: lease.id,
          riskTier,
          reason: `Matched lease ${lease.label}.`,
        }
      }
      continue
    }
    if (request.kind === 'command') {
      const prefixes = lease.scope.commandPrefixes ?? []
      const cmd = (request.command ?? '').trim()
      if (cmd && prefixes.some((prefix) => cmd === prefix || cmd.startsWith(`${prefix} `))) {
        return {
          allowed: true,
          leaseId: lease.id,
          riskTier,
          reason: `Matched lease ${lease.label}.`,
        }
      }
      continue
    }
    if (request.kind === 'network') {
      const domains = lease.scope.domains ?? []
      const host = (request.domain ?? '').trim().toLowerCase()
      if (
        host &&
        domains.some((d) => {
          const norm = d.trim().toLowerCase()
          return host === norm || host.endsWith(`.${norm}`)
        })
      ) {
        return {
          allowed: true,
          leaseId: lease.id,
          riskTier,
          reason: `Matched lease ${lease.label}.`,
        }
      }
      continue
    }
    if (request.kind === 'tool') {
      const tools = lease.scope.toolNames ?? []
      if (request.toolName && tools.includes(request.toolName)) {
        return {
          allowed: true,
          leaseId: lease.id,
          riskTier,
          reason: `Matched lease ${lease.label}.`,
        }
      }
    }
  }

  return {
    allowed: false,
    riskTier,
    reason: 'No active capability lease covers this action.',
  }
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)

export const capabilityLeaseToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'propose', 'evaluate', 'revoke']),
  leaseId: Schema.optional(id),
  label: Schema.optional(toolShortText),
  taskId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  pathGlobs: Schema.optional(maxValue(mutableArray(toolShortText), 16)),
  commandPrefixes: Schema.optional(maxValue(mutableArray(toolShortText), 16)),
  domains: Schema.optional(maxValue(mutableArray(toolShortText), 16)),
  durationMinutes: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 5, maximum: 480 })),
    ),
  ),
  checkKind: Schema.optional(
    Schema.Literals([
      'file_edit',
      'command',
      'network',
      'tool',
      'git_push',
      'db_migration',
      'deploy',
    ]),
  ),
  checkTarget: Schema.optional(toolShortText),
})
export type CapabilityLeaseToolInput = Schema.Schema.Type<typeof capabilityLeaseToolInputSchema>
