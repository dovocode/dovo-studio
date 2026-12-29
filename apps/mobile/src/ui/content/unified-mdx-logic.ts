import { decodeResult, unifiedMdxBlockSpecSchema, type UnifiedMdxBlockSpec } from '@dovo/protocol'

export type NormalizedChecklistRow = {
  id: string
  label: string
  checked: boolean
  detail?: string
}

export type NormalizedStepRow = {
  id: string
  title: string
  status: 'done' | 'active' | 'pending' | 'failed'
  detail?: string
}

export type NormalizedMetricTile = {
  id: string
  label: string
  value: string
  delta?: string
}

export type NormalizedFindingRow = {
  id: string
  title: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  location?: string
  summary: string
}

export type NormalizedTableBlock = {
  columns: string[]
  rows: string[][]
}

export type NormalizedUnifiedMdxBlock =
  | { kind: 'Checklist'; title?: string; items: NormalizedChecklistRow[] }
  | { kind: 'Steps'; title?: string; items: NormalizedStepRow[] }
  | { kind: 'Table'; title?: string; table: NormalizedTableBlock }
  | { kind: 'MetricGrid'; title?: string; items: NormalizedMetricTile[] }
  | { kind: 'Finding'; title?: string; items: NormalizedFindingRow[] }

function asText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return fallback
}

/** Validate an untrusted JSON payload against the shared UnifiedMdxBlockSpec protocol schema. */
export function parseUnifiedMdxBlockSpec(raw: unknown): UnifiedMdxBlockSpec | null {
  const result = decodeResult(unifiedMdxBlockSpecSchema, raw)
  return result.success ? result.data : null
}

/** Normalize any valid UnifiedMdxBlockSpec into typed native render models for mobile UI. */
export function normalizeUnifiedMdxBlock(spec: UnifiedMdxBlockSpec): NormalizedUnifiedMdxBlock {
  switch (spec.kind) {
    case 'Checklist':
      return {
        kind: 'Checklist',
        title: spec.title,
        items: spec.items.map((item, idx) => ({
          id: asText(item.id, `check-${idx}`),
          label: asText(item.label ?? item.title ?? item.text, `Item ${idx + 1}`),
          checked: Boolean(item.checked ?? item.done),
          ...(asText(item.detail) ? { detail: asText(item.detail) } : {}),
        })),
      }
    case 'Steps':
      return {
        kind: 'Steps',
        title: spec.title,
        items: spec.items.map((item, idx) => {
          const rawStatus = asText(item.status, 'pending')
          const status: NormalizedStepRow['status'] =
            rawStatus === 'done' ||
            rawStatus === 'active' ||
            rawStatus === 'failed' ||
            rawStatus === 'pending'
              ? rawStatus
              : 'pending'
          return {
            id: asText(item.id, `step-${idx}`),
            title: asText(item.title ?? item.label, `Step ${idx + 1}`),
            status,
            ...(asText(item.detail ?? item.summary)
              ? { detail: asText(item.detail ?? item.summary) }
              : {}),
          }
        }),
      }
    case 'Table': {
      const columnSet = new Set<string>()
      for (const row of spec.items) {
        for (const key of Object.keys(row)) columnSet.add(key)
      }
      const columns = [...columnSet]
      const rows = spec.items.map((row) => columns.map((col) => asText(row[col], '')))
      return {
        kind: 'Table',
        title: spec.title,
        table: { columns, rows },
      }
    }
    case 'MetricGrid':
      return {
        kind: 'MetricGrid',
        title: spec.title,
        items: spec.items.map((item, idx) => ({
          id: asText(item.id, `metric-${idx}`),
          label: asText(item.label ?? item.name, `Metric ${idx + 1}`),
          value: asText(item.value, '0'),
          ...(asText(item.delta) ? { delta: asText(item.delta) } : {}),
        })),
      }
    case 'Finding':
      return {
        kind: 'Finding',
        title: spec.title,
        items: spec.items.map((item, idx) => {
          const rawSeverity = asText(item.severity, 'medium')
          const severity: NormalizedFindingRow['severity'] =
            rawSeverity === 'critical' ||
            rawSeverity === 'high' ||
            rawSeverity === 'medium' ||
            rawSeverity === 'low'
              ? rawSeverity
              : 'medium'
          const filePath = asText(item.filePath ?? item.path)
          const line = asText(item.line)
          const location = filePath ? (line ? `${filePath}:${line}` : filePath) : undefined
          return {
            id: asText(item.id, `finding-${idx}`),
            title: asText(item.title, `Finding ${idx + 1}`),
            severity,
            ...(location ? { location } : {}),
            summary: asText(item.summary ?? item.reproSummary ?? item.detail),
          }
        }),
      }
  }
}
