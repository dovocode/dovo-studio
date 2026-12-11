import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

/** User-hosted HTTP/HTTPS quota source (HTTP explicitly allowed for LAN/VPN/Tailscale/NetBird endpoints). */
export const customHttpQuotaSourceSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  label: maxValue(minValue(Schema.String, 1), 120),
  url: maxValue(minValue(Schema.String, 1), 1000),
  /** Optional secret reference name for Authorization header (never stored inline as a literal token). */
  authHeaderSecretRef: Schema.optional(maxValue(Schema.String, 160)),
  enabled: Schema.Boolean,
})
export type CustomHttpQuotaSource = Schema.Schema.Type<typeof customHttpQuotaSourceSchema>

export const customHttpQuotaSnapshotSchema = mutableStruct({
  sourceId: Schema.String,
  label: Schema.String,
  ok: Schema.Boolean,
  usedPercent: Schema.optional(Schema.Number.check(Schema.isFinite())),
  remainingUsd: Schema.optional(Schema.Number.check(Schema.isFinite())),
  limitUsd: Schema.optional(Schema.Number.check(Schema.isFinite())),
  resetsAt: Schema.optional(isoDateTime(Schema.String)),
  summary: Schema.optional(maxValue(Schema.String, 280)),
  error: Schema.optional(maxValue(Schema.String, 280)),
  fetchedAt: isoDateTime(Schema.String),
})
export type CustomHttpQuotaSnapshot = Schema.Schema.Type<typeof customHttpQuotaSnapshotSchema>

export const customHttpQuotaResponseSchema = mutableStruct({
  snapshots: mutableArray(customHttpQuotaSnapshotSchema),
})

/** Normalize flexible JSON shapes returned by custom self-hosted quota endpoints. */
export function normalizeCustomHttpQuotaPayload(
  source: Pick<CustomHttpQuotaSource, 'id' | 'label'>,
  payload: unknown,
  fetchedAt: string,
): CustomHttpQuotaSnapshot {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      sourceId: source.id,
      label: source.label,
      ok: false,
      error: 'Expected a JSON object from custom quota endpoint.',
      fetchedAt,
    }
  }
  const rec = payload as Record<string, unknown>
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined

  const usedPercent =
    num(rec.usedPercent) ??
    num(rec.used_percent) ??
    (num(rec.used) !== undefined && num(rec.limit) !== undefined && num(rec.limit)! > 0
      ? Math.round((num(rec.used)! / num(rec.limit)!) * 1000) / 10
      : undefined)
  const remainingUsd = num(rec.remainingUsd) ?? num(rec.remaining_usd) ?? num(rec.balanceUsd)
  const limitUsd = num(rec.limitUsd) ?? num(rec.limit_usd)
  const resetsAt =
    typeof rec.resetsAt === 'string'
      ? rec.resetsAt
      : typeof rec.resets_at === 'string'
        ? rec.resets_at
        : undefined
  const summary =
    typeof rec.summary === 'string'
      ? rec.summary.slice(0, 280)
      : usedPercent !== undefined
        ? `${usedPercent}% used`
        : remainingUsd !== undefined
          ? `$${remainingUsd.toFixed(2)} remaining`
          : 'Quota reachable'

  return {
    sourceId: source.id,
    label: source.label,
    ok: true,
    usedPercent,
    remainingUsd,
    limitUsd,
    resetsAt,
    summary,
    fetchedAt,
  }
}
