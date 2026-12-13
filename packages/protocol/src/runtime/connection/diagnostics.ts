import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../../shared/schema.js'
import { peerDiagnosticsSchema } from './peer-diagnostics.js'
const backupEntry = mutableStruct({
  path: Schema.String,
  size: Schema.Number,
  createdAt: Schema.String,
})
const scheduler = mutableStruct({
  lastSuccess: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
const memoryOperation = mutableStruct({
  name: Schema.String,
  endedAt: Schema.String,
  durationMs: Schema.Number,
  heapGrowthBytes: Schema.Number,
})
const timingSummary = mutableStruct({
  count: Schema.Int,
  p95Ms: Schema.Number,
  p99Ms: Schema.Number,
  maxMs: Schema.Number,
})
/** Approximate: heap growth includes concurrent work and garbage-collection timing. */
export const runtimeMemoryDiagnosticsSchema = mutableStruct({
  freezes: Schema.optional(
    mutableStruct({
      enabled: Schema.Boolean,
      error: Schema.optional(Schema.String),
      profiles: mutableArray(
        mutableStruct({
          at: Schema.String,
          durationMs: Schema.Number,
          samples: Schema.Number,
          functions: mutableArray(mutableStruct({ name: Schema.String, samples: Schema.Number })),
        }),
      ),
    }),
  ),
  protection: Schema.optional(
    mutableStruct({
      mode: Schema.Literals(['sampled', 'unavailable']),
      detail: Schema.String,
      ownedRuns: Schema.Number,
      uncoveredRuns: Schema.Number,
      runs: Schema.optional(
        mutableArray(
          mutableStruct({
            taskId: Schema.String,
            runId: Schema.String,
            mode: Schema.Literals(['sampled', 'unavailable']),
          }),
        ),
      ),
      budgetBytes: Schema.optional(Schema.Number),
      headroomBytes: Schema.optional(Schema.Number),
      availableBytes: Schema.optional(Schema.Number),
      ownedRssBytes: Schema.optional(Schema.Number),
      sampledAt: Schema.optional(Schema.String),
      lastStop: Schema.optional(
        mutableStruct({
          taskId: Schema.String,
          runId: Schema.String,
          at: Schema.String,
          reason: Schema.String,
        }),
      ),
    }),
  ),
  sampledAt: Schema.String,
  heapUsedBytes: Schema.Number,
  heapLimitBytes: Schema.Number,
  rssBytes: Schema.Number,
  /** External memory includes ArrayBuffers; these values must not be summed. */
  externalBytes: Schema.optional(Schema.Number),
  arrayBufferBytes: Schema.optional(Schema.Number),
  gc: Schema.optional(mutableStruct({ collections: Schema.Number, durationMs: Schema.Number })),
  timerDelay: Schema.optional(timingSummary),
  notificationPreparation: Schema.optional(timingSummary),
  eventLoopUtilization: Schema.optional(Schema.Number),
  /** Null when this platform cannot list the runtime's own descendant processes. */
  children: Schema.NullOr(
    mutableStruct({ processes: Schema.Number, rssBytes: Schema.Number, truncated: Schema.Boolean }),
  ),
  recent: mutableArray(memoryOperation),
  spikes: mutableArray(
    mutableStruct({
      at: Schema.String,
      heapUsedBytes: Schema.Number,
      growthBytes: Schema.Number,
      externalBytes: Schema.optional(Schema.Number),
      externalGrowthBytes: Schema.optional(Schema.Number),
      rssBytes: Schema.Number,
      concurrentOperations: Schema.Number,
      suspects: mutableArray(
        mutableStruct({
          name: Schema.String,
          heapGrowthBytes: Schema.Number,
          running: Schema.Boolean,
        }),
      ),
    }),
  ),
})
export type RuntimeMemoryDiagnostics = Schema.Schema.Type<typeof runtimeMemoryDiagnosticsSchema>
export const runtimeBackupProgressSchema = mutableStruct({
  startedAt: Schema.String,
  phase: Schema.Literals(['preparing', 'copying', 'verifying', 'publishing']),
  copiedPages: Schema.optional(Schema.Number),
  totalPages: Schema.optional(Schema.Number),
})
export type RuntimeBackupProgress = typeof runtimeBackupProgressSchema.Type
export const runtimeDiagnosticsSchema = mutableStruct({
  ready: Schema.Boolean,
  checkedAt: Schema.String,
  warnings: mutableArray(Schema.String),
  // Optional for runtimes released before replication health was included.
  replication: Schema.optional(
    mutableArray(
      mutableStruct({
        channel: Schema.String,
        revision: Schema.Number,
        error: Schema.NullOr(Schema.String),
        peers: mutableArray(
          mutableStruct({
            name: Schema.String,
            error: Schema.NullOr(Schema.String),
            lastSuccess: Schema.optional(Schema.NullOr(Schema.String)),
          }),
        ),
      }),
    ),
  ),
  internet: Schema.optional(peerDiagnosticsSchema),
  roots: mutableStruct({
    database: Schema.String,
    worktrees: Schema.String,
    worktreesSource: Schema.String,
  }),
  storage: mutableStruct({
    available: Schema.Boolean,
    freeBytes: Schema.NullOr(Schema.Number),
    error: Schema.NullOr(Schema.String),
  }),
  schedulers: mutableStruct({
    tasks: scheduler,
    jobs: scheduler,
    errors: mutableArray(mutableStruct({ id: Schema.String, error: Schema.String })),
  }),
  queues: mutableStruct({
    queued: Schema.Number,
    paused: Schema.Number,
    waitingQuestions: Schema.Number,
    waitingApprovals: Schema.Number,
  }),
  operations: mutableArray(
    mutableStruct({
      taskId: Schema.String,
      title: Schema.String,
      durationMs: Schema.Number,
      state: Schema.String,
    }),
  ),
  uncertain: mutableStruct({
    count: Schema.Number,
    actions: mutableArray(
      mutableStruct({ taskId: Schema.String, kind: Schema.String, updatedAt: Schema.String }),
    ),
  }),
  backups: mutableStruct({
    entries: mutableArray(backupEntry),
    failure: Schema.NullOr(mutableStruct({ at: Schema.String, message: Schema.String })),
    active: Schema.Boolean,
    progress: Schema.optional(runtimeBackupProgressSchema),
    maxCount: Schema.Number,
    maxBytes: Schema.Number,
  }),
  // Optional so clients keep reading runtimes released before memory attribution.
  memory: Schema.optional(runtimeMemoryDiagnosticsSchema),
})
export type RuntimeDiagnostics = Schema.Schema.Type<typeof runtimeDiagnosticsSchema>
export const runtimeBackupResponseSchema = backupEntry

export const databaseSpaceSchema = mutableStruct({
  persistent: Schema.Boolean,
  fileBytes: Schema.Number,
  walBytes: Schema.Number,
  logicalBytes: Schema.Number,
  reclaimableBytes: Schema.Number,
  freeBytes: Schema.NullOr(Schema.Number),
})
export const databaseSpaceRecoverySchema = mutableStruct({
  before: databaseSpaceSchema,
  after: databaseSpaceSchema,
  backup: backupEntry,
  durationMs: Schema.Number,
})
