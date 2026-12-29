import {
  decodeResult,
  mutableStruct,
  type MdxUiFindingNode,
  type MdxUiNode,
  type UnifiedMdxBlockSpec,
} from '@dovo/protocol'
import { Schema } from 'effect'

const text = Schema.String
const optionalText = Schema.optional(Schema.String)

/** One item contract per block kind. The canonical spec leaves items open, so check them here. */
const itemSchemas = {
  Checklist: mutableStruct({
    label: text,
    status: Schema.optional(Schema.Literals(['pass', 'fail', 'skip', 'pending'])),
    note: optionalText,
  }),
  Steps: mutableStruct({
    title: text,
    status: Schema.optional(Schema.Literals(['done', 'active', 'pending', 'error'])),
    detail: optionalText,
  }),
  Table: Schema.Record(
    Schema.String,
    Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Null]),
  ),
  MetricGrid: mutableStruct({
    label: text,
    value: Schema.Union([Schema.String, Schema.Number]),
    delta: optionalText,
    caption: optionalText,
    tone: Schema.optional(Schema.Literals(['neutral', 'info', 'success', 'warning', 'danger'])),
  }),
  Finding: mutableStruct({
    severity: Schema.Literals(['critical', 'high', 'medium', 'low', 'info']),
    title: text,
    file: optionalText,
    line: Schema.optional(Schema.Number),
    rule: optionalText,
    fix: optionalText,
    detail: optionalText,
  }),
} satisfies Record<UnifiedMdxBlockSpec['kind'], Schema.Codec<unknown, unknown>>

export type UnifiedBlockKind = UnifiedMdxBlockSpec['kind']
export type UnifiedBlockItem<K extends UnifiedBlockKind> = (typeof itemSchemas)[K]['Type']

/** The block renders native lists and tables, so its wrapper only needs a grouping role. */
const wrapperRoles = ['group', 'region', 'figure', 'note', 'status'] as const
type WrapperRole = (typeof wrapperRoles)[number]
export const unifiedBlockRole = (ariaRole: string): WrapperRole =>
  wrapperRoles.find((role) => role === ariaRole) ?? 'group'

/** Build a canonical block with checked items for its kind. */
export const unifiedBlock = <K extends UnifiedBlockKind>(
  kind: K,
  items: readonly UnifiedBlockItem<K>[],
  options: { title?: string; ariaRole?: WrapperRole } = {},
): UnifiedMdxBlockSpec => ({
  kind,
  version: 1,
  ariaRole: options.ariaRole ?? 'group',
  ...(options.title ? { title: options.title } : {}),
  items: items.map((item) => ({ ...(item as Record<string, unknown>) })),
})

function readItems<K extends UnifiedBlockKind>(kind: K, items: readonly unknown[]) {
  const schema = itemSchemas[kind] as unknown as Schema.Codec<UnifiedBlockItem<K>, unknown>
  return items.flatMap((item) => {
    const result = decodeResult(schema, item)
    return result.success ? [result.data] : []
  })
}

const paragraph = (value: string | undefined): MdxUiNode[] =>
  value ? [{ kind: 'text', text: value }] : []

function compile(spec: UnifiedMdxBlockSpec): { nodes: MdxUiNode[]; shown: number } {
  const { title } = spec
  switch (spec.kind) {
    case 'Checklist': {
      const items = readItems('Checklist', spec.items)
      return {
        shown: items.length,
        nodes: [
          {
            kind: 'checklist',
            title,
            items: items.map(({ label, status = 'pending', note }) => ({ label, status, note })),
          },
        ],
      }
    }
    case 'Steps': {
      const items = readItems('Steps', spec.items)
      return {
        shown: items.length,
        nodes: [
          {
            kind: 'steps',
            steps: items.map(({ title, status = 'pending', detail }) => ({
              title,
              status,
              children: paragraph(detail),
            })),
          },
        ],
      }
    }
    case 'Table': {
      const items = readItems('Table', spec.items)
      const headers = [...new Set(items.flatMap((item) => Object.keys(item)))]
      return {
        shown: items.length,
        nodes: [
          {
            kind: 'table',
            title,
            headers,
            rows: items.map((item) => headers.map((header) => String(item[header] ?? ''))),
          },
        ],
      }
    }
    case 'MetricGrid': {
      const items = readItems('MetricGrid', spec.items)
      const cols = Math.min(4, Math.max(1, items.length)) as 1 | 2 | 3 | 4
      return {
        shown: items.length,
        nodes: [
          {
            kind: 'grid',
            cols,
            children: items.map(({ value, tone = 'neutral', ...item }) => ({
              kind: 'metric' as const,
              ...item,
              value: String(value),
              tone,
            })),
          },
        ],
      }
    }
    case 'Finding': {
      const items = readItems('Finding', spec.items)
      return {
        shown: items.length,
        nodes: [
          {
            kind: 'review-list',
            title,
            findings: items.map(({ detail, ...item }): MdxUiFindingNode => ({
              kind: 'finding',
              ...item,
              children: paragraph(detail),
            })),
          },
        ],
      }
    }
  }
}

/** Kinds whose own block already prints the title. */
const titledKinds: ReadonlySet<UnifiedBlockKind> = new Set(['Checklist', 'Table', 'Finding'])

export function compileUnifiedBlock(spec: UnifiedMdxBlockSpec) {
  const { nodes, shown } = compile(spec)
  return {
    nodes: shown ? nodes : [],
    heading: titledKinds.has(spec.kind) ? undefined : spec.title,
    skipped: spec.items.length - shown,
  }
}
