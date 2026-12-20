import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

// Schema leaves only: the agent tool bridge imports these without the dry-run logic.

/** Simulated CI outcome for `pipeline-wait` steps during dry runs. */
export const dryRunPipelineOutcomeSchema = Schema.Literals([
  'success',
  'failure',
  'timed_out',
  'cancelled',
  'unavailable',
])
export type DryRunPipelineOutcome = typeof dryRunPipelineOutcomeSchema.Type

/** Simulated cumulative usage metrics for dry-running routine spending limits. */
export const dryRunSimulatedUsageSchema = mutableStruct({
  minutes: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  tokens: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  costUsd: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
})
export type DryRunSimulatedUsage = typeof dryRunSimulatedUsageSchema.Type

/** Sample trigger data for a dry run. Absent fields use generated defaults. */
export const automationDryRunInputSchema = mutableStruct({
  /** Webhook body or GitHub event, as a real delivery would pass it to the steps. */
  payload: Schema.optional(Schema.Unknown),
  /** Due time for a schedule or one-time trigger. */
  scheduledFor: Schema.optional(isoDateTime(Schema.String)),
  /** Content of the monitored source. */
  sourceText: Schema.optional(maxValue(Schema.String, 64 * 1024)),
  /** Treat the monitored source as unchanged since the last successful run. */
  sourceUnchanged: Schema.optional(Schema.Boolean),
  /** JSON object mapping task step IDs to sample results. */
  stepResults: Schema.optional(maxValue(Schema.String, 16 * 1024)),
  /** Optional simulated usage for testing routine policy limits in dry runs. */
  simulatedUsage: Schema.optional(dryRunSimulatedUsageSchema),
  /** Optional simulated CI outcome for testing `pipeline-wait` branches in dry runs. */
  pipelineOutcome: Schema.optional(dryRunPipelineOutcomeSchema),
})
export type AutomationDryRunInput = typeof automationDryRunInputSchema.Type

/** Simulate a failed task or a rejected review at this step. Later steps are not reached. */
export const automationDryRunStopAtSchema = maxValue(minValue(Schema.String, 1), 200)
