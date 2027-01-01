import { mutableArray, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'

export const storageBreakdownSchema = mutableStruct({
  dbBytes: Schema.Number,
  walBytes: Schema.Number,
  telemetryDbBytes: Schema.optional(Schema.Number),
  telemetryWalBytes: Schema.optional(Schema.Number),
  blobsBytes: Schema.optional(Schema.Number),
  blobsFiles: Schema.optional(Schema.Number),
  totalBytes: Schema.Number,
  tables: mutableArray(mutableStruct({ name: Schema.String, bytes: Schema.Number })),
  prunableToolPayloadBytes: Schema.Number,
  prunableToolPayloadRows: Schema.Number,
})
export type StorageBreakdown = Schema.Schema.Type<typeof storageBreakdownSchema>

export const storageCleanupSchema = mutableStruct({
  ok: Schema.Boolean,
  dryRun: Schema.Boolean,
  prunedRows: Schema.Number,
  estimatedReclaimedBytes: Schema.Number,
  beforeBytes: Schema.Number,
  afterBytes: Schema.Number,
})
export type StorageCleanup = Schema.Schema.Type<typeof storageCleanupSchema>

export const backupsStatusSchema = mutableStruct({
  entries: mutableArray(
    mutableStruct({
      path: Schema.String,
      size: Schema.Number,
      createdAt: Schema.String,
    }),
  ),
  failure: Schema.NullOr(mutableStruct({ at: Schema.String, message: Schema.String })),
  active: Schema.Boolean,
  maxCount: Schema.Number,
  maxBytes: Schema.Number,
})
export type BackupsStatus = Schema.Schema.Type<typeof backupsStatusSchema>

export const recoveryExportSchema = mutableStruct({
  ok: Schema.Boolean,
  output: Schema.String,
  snapshot: Schema.String,
  tables: mutableArray(
    mutableStruct({
      table: Schema.String,
      records: Schema.Number,
      invalidJson: Schema.Number,
    }),
  ),
  conversationIssues: mutableArray(Schema.String),
})
export type RecoveryExportResult = Schema.Schema.Type<typeof recoveryExportSchema>

export const restoreRehearseSchema = mutableStruct({
  ok: Schema.Boolean,
  backupPath: Schema.String,
  restoredInIsolation: Schema.Boolean,
  historyValid: Schema.Boolean,
  invalidJson: Schema.Number,
  conversationIssues: mutableArray(Schema.String),
})
export type RestoreRehearseResult = Schema.Schema.Type<typeof restoreRehearseSchema>

/** WAL size threshold (64 MiB) above which we show an actionable checkpoint warning. */
export const HIGH_WAL_WARNING_BYTES = 64 * 1024 * 1024

export const backupRetentionCounts = [3, 5, 10, 20, 50] as const
export const backupRetentionByteCaps = [
  256 * 1024 * 1024,
  512 * 1024 * 1024,
  1024 * 1024 * 1024,
  2 * 1024 * 1024 * 1024,
  5 * 1024 * 1024 * 1024,
] as const
export const cleanupIntervalDays = [7, 14, 30] as const

/** The first match wins, so narrow prefixes come before wide ones. */
const categories: readonly { label: string; prefixes: readonly string[] }[] = [
  { label: 'Search index', prefixes: ['conversation_search', 'thread_search', 'search_'] },
  { label: 'Tool output and activity', prefixes: ['activity', 'remote_mcp_events'] },
  { label: 'Blobs store', prefixes: ['blobs_store'] },
  {
    label: 'Threads and messages',
    prefixes: [
      'conversation_',
      'checkpoint_',
      'workspace_',
      'thread_',
      'task_',
      'history_',
      'documents',
    ],
  },
  { label: 'Attachments', prefixes: ['attachment', 'queued_attachment', 'abandoned_attachment'] },
  { label: 'Artifacts and plans', prefixes: ['artifact', 'brief', 'dashboard'] },
  {
    label: 'Pull requests and forges',
    prefixes: ['pull_', 'peer_pull_', 'shared_retrieval', 'review_', 'forge_', 'diff_line'],
  },
  { label: 'Bots', prefixes: ['bot_'] },
  { label: 'Browser', prefixes: ['browser_'] },
  { label: 'Usage history', prefixes: ['usage_'] },
]
const otherLabel = 'Everything else'

export type StorageCategory = { label: string; bytes: number; share: number }

/** SQLite reports indexes next to tables. Their names start with the table they belong to. */
export function storageCategories(tables: StorageBreakdown['tables']): StorageCategory[] {
  const total = tables.reduce((sum, { bytes }) => sum + bytes, 0)
  const totals = new Map<string, number>()
  for (const { name, bytes } of tables) {
    const owner = name.replace(/^sqlite_autoindex_/, '').replace(/^idx_/, '')
    const label =
      categories.find(({ prefixes }) => prefixes.some((prefix) => owner.startsWith(prefix)))
        ?.label ?? otherLabel
    totals.set(label, (totals.get(label) ?? 0) + bytes)
  }
  return [...totals]
    .filter(([, bytes]) => bytes > 0)
    .map(([label, bytes]) => ({ label, bytes, share: bytes / total }))
    .sort(
      (a, b) =>
        Number(a.label === otherLabel) - Number(b.label === otherLabel) || b.bytes - a.bytes,
    )
}

const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const

export function storageSize(bytes: number): string {
  const unit = Math.min(
    units.length - 1,
    Math.max(0, Math.floor(Math.log(Math.max(1, bytes)) / Math.log(1024))),
  )
  const value = bytes / 1024 ** unit
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

/** What a cleanup did to the database file. Sizes that read the same are shown as the difference. */
export function cleanupEffect({
  beforeBytes,
  afterBytes,
}: Pick<StorageCleanup, 'beforeBytes' | 'afterBytes'>) {
  if (afterBytes >= beforeBytes) return { kind: 'unchanged' } as const
  const [before, after] = [storageSize(beforeBytes), storageSize(afterBytes)]
  return before === after
    ? ({ kind: 'smaller', freed: storageSize(beforeBytes - afterBytes) } as const)
    : ({ kind: 'resized', before, after } as const)
}

export const retentionDays = [30, 60, 90, 180, 365] as const
