import { conditionalReadFields } from '../../shared/conditional-read.js'
import {
  forgeReadGuardFields,
  forgeDestinationGuardFields,
  forgeIdentityTokenSchema,
} from './source-identity.js'
import { mutableStruct, mutableArray } from '../../shared/schema.js'
import { minValue, maxValue, refine, urlSchema } from '../../shared/schema.js'
import { Schema, Effect } from 'effect'
import { forgeProviderSchema } from './forges.js'
import { jiraIssueFiltersSchema, jiraStatusCategorySchema } from './jira.js'
const id = refine(
  maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 300),
  (value) => !/[\p{Cc}]/u.test(value) && !['.', '..'].includes(value),
)
const url = refine(
  urlSchema({
    protocol: /^https?$/,
  }),
  (value) => {
    try {
      const parsed = new URL(value)
      return !parsed.username && !parsed.password
    } catch {
      return false
    }
  },
)
const cached = {
  cachedAt: Schema.optional(Schema.String),
  stale: Schema.optional(Schema.Boolean),
  refreshError: Schema.optional(Schema.String),
}
export const forgeIssueSectionSchema = Schema.Literals(['overview', 'discussion'])
export type ForgeIssueSection = typeof forgeIssueSectionSchema.Type
export const forgePipelineSectionSchema = Schema.Literals(['overview', 'jobs', 'graph'])
export type ForgePipelineSection = typeof forgePipelineSectionSchema.Type
export const forgeWorkQuerySchema = mutableStruct({
  ...conditionalReadFields,
  ...forgeReadGuardFields,
  ...forgeDestinationGuardFields,
  jiraFilters: Schema.optional(jiraIssueFiltersSchema),
  section: Schema.optional(Schema.Literals(['overview', 'discussion', 'jobs', 'graph'])),
  revision: Schema.optional(maxValue(Schema.String, 1000)),
  cursor: Schema.optional(maxValue(Schema.String, 4000)),
  sha: Schema.optional(
    refine(Schema.String, (value) => /^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/.test(value)),
  ),
  query: Schema.optional(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 300)),
  state: maxValue(Schema.String, 100).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'open')),
  ),
  refresh: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
})
export const forgeWorkOptionsSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  provider: Schema.Union([forgeProviderSchema, Schema.Literal('jira')]),
  issues: Schema.Boolean,
  issueNotice: Schema.optional(Schema.String),
  issueTypes: mutableArray(Schema.String).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  issueStates: mutableArray(Schema.String).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  issueSearch: Schema.optional(Schema.Boolean),
  assignees: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => true))),
  labels: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  pipelines: Schema.Boolean,
  pipelineNotice: Schema.optional(Schema.String),
  pipelineActions: mutableArray(Schema.Literals(['run', 'rerun', 'cancel', 'enable', 'disable'])),
})
export type ForgeWorkOptions = Schema.Schema.Type<typeof forgeWorkOptionsSchema>
export const forgeIssueSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  id,
  title: Schema.String,
  body: Schema.String,
  state: Schema.String,
  statusCategory: Schema.optional(jiraStatusCategorySchema),
  type: Schema.String.pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'Issue'))),
  url,
  author: Schema.String,
  priority: Schema.optional(Schema.String),
  assignees: mutableArray(Schema.String),
  assigneeNames: Schema.optional(mutableArray(Schema.String)),
  labels: mutableArray(Schema.String),
  updatedAt: Schema.String,
  revision: Schema.String,
  bodyFormat: Schema.Literals(['markdown', 'html']).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'markdown')),
  ),
  preview: Schema.optional(Schema.String),
  bodyNotice: Schema.optional(Schema.String),
})
export type ForgeIssue = Schema.Schema.Type<typeof forgeIssueSchema>
export const forgeIssuePageSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  items: mutableArray(forgeIssueSchema),
  next: Schema.optional(Schema.String),
  ...cached,
})
export const forgeIssueDetailSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  issue: forgeIssueSchema,
  discussionNotice: Schema.optional(Schema.String),
  comments: mutableArray(
    mutableStruct({
      id,
      body: Schema.String,
      author: Schema.String,
      createdAt: Schema.String,
      url: Schema.optional(url),
      bodyFormat: Schema.Literals(['markdown', 'html']).pipe(
        Schema.withDecodingDefaultType(Effect.sync(() => 'markdown')),
      ),
    }),
  ),
  next: Schema.optional(Schema.String),
  ...cached,
})
export type ForgeIssueDetail = Schema.Schema.Type<typeof forgeIssueDetailSchema>
/** Only combine discussion with the exact issue snapshot and destination it was read from. */
export function matchingIssueSection(
  overview: ForgeIssueDetail | undefined,
  discussion: ForgeIssueDetail | undefined,
) {
  return (
    !!overview &&
    !!discussion &&
    overview.issue.id === discussion.issue.id &&
    overview.issue.url === discussion.issue.url &&
    overview.destination === discussion.destination &&
    overview.issue.revision === discussion.issue.revision
  )
}
export function combineIssueSections(
  overview: ForgeIssueDetail | undefined,
  discussion: ForgeIssueDetail | undefined,
): ForgeIssueDetail | undefined {
  if (!overview) return undefined
  const current = matchingIssueSection(overview, discussion) ? discussion : undefined
  return {
    ...overview,
    comments: current?.comments ?? [],
    next: current?.next,
    discussionNotice: current?.discussionNotice,
  }
}
const fields = {
  title: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 1000),
  body: maxValue(Schema.String, 100000),
  assignees: maxValue(
    mutableArray(maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 300)),
    20,
  ),
  labels: maxValue(
    mutableArray(maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 100)),
    100,
  ),
}
export const forgeIssueCreateSchema = mutableStruct({
  ...forgeDestinationGuardFields,
  ...fields,
  assignees: fields.assignees.pipe(Schema.withDecodingDefaultType(Effect.sync(() => []))),
  labels: fields.labels.pipe(Schema.withDecodingDefaultType(Effect.sync(() => []))),
  type: maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 100).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'Issue')),
  ),
})
export type ForgeIssueCreate = Schema.Schema.Type<typeof forgeIssueCreateSchema>
export const forgeIssueActionSchema = Schema.Union([
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('edit'),
    id,
    revision: id,
    title: Schema.optional(fields.title),
    body: Schema.optional(fields.body),
    state: Schema.optional(
      maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 100),
    ),
    assignees: Schema.optional(fields.assignees),
    labels: Schema.optional(fields.labels),
  }),
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('comment'),
    id,
    revision: id,
    body: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 100000),
  }),
])
export type ForgeIssueAction = Schema.Schema.Type<typeof forgeIssueActionSchema>
const pipelineTiming = {
  startedAt: Schema.optional(Schema.String),
  completedAt: Schema.optional(Schema.String),
}
const pipelineErrors = Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 2000)), 10))
export const forgePipelineSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  id,
  title: Schema.String,
  url,
  ref: Schema.String,
  sha: Schema.String,
  actor: Schema.String,
  status: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  definition: Schema.optional(Schema.String),
  number: Schema.optional(Schema.String),
  attempt: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isFinite()))
      .pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      )
      .pipe(Schema.check(Schema.isGreaterThan(0))),
  ),
  event: Schema.optional(Schema.String),
  workflow: Schema.optional(Schema.String),
  commitMessage: Schema.optional(Schema.String),
  errors: pipelineErrors,
  ...pipelineTiming,
})
export type ForgePipeline = Schema.Schema.Type<typeof forgePipelineSchema>
export const forgePipelinePageSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  items: mutableArray(forgePipelineSchema),
  next: Schema.optional(Schema.String),
  ...cached,
})
export const forgePipelineStepSchema = mutableStruct({
  id,
  name: Schema.String,
  status: Schema.String,
  number: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isFinite()))
      .pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      )
      .pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
  url: Schema.optional(url),
  errors: pipelineErrors,
  ...pipelineTiming,
})
export type ForgePipelineStep = Schema.Schema.Type<typeof forgePipelineStepSchema>
export const forgePipelineJobSchema = mutableStruct({
  id,
  name: Schema.String,
  status: Schema.String,
  url,
  runner: Schema.optional(Schema.String),
  unavailableRunner: Schema.optional(Schema.String),
  steps: Schema.optional(mutableArray(forgePipelineStepSchema)),
  errors: pipelineErrors,
  ...pipelineTiming,
})
export type ForgePipelineJob = Schema.Schema.Type<typeof forgePipelineJobSchema>
export const forgePipelineGraphNodeSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  needs: mutableArray(Schema.String),
  jobIds: mutableArray(Schema.String),
})
export type ForgePipelineGraphNode = Schema.Schema.Type<typeof forgePipelineGraphNodeSchema>
export const forgePipelineDetailSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  graph: Schema.optional(mutableArray(forgePipelineGraphNodeSchema)),
  graphNotice: Schema.optional(Schema.String),
  run: forgePipelineSchema,
  jobs: mutableArray(forgePipelineJobSchema),
  next: Schema.optional(Schema.String),
  ...cached,
})
export type ForgePipelineDetail = Schema.Schema.Type<typeof forgePipelineDetailSchema>
export const forgePipelineComparisonSchema = mutableStruct({
  current: forgePipelineDetailSchema,
  baseline: Schema.NullOr(forgePipelineDetailSchema),
})
export type ForgePipelineComparison = typeof forgePipelineComparisonSchema.Type
/** Attempt-less providers reuse IDs on retry; their update time distinguishes job snapshots. */
export function pipelineRevision(run: ForgePipeline) {
  return JSON.stringify([run.sha, run.attempt ?? run.updatedAt])
}
/** Same pipeline run and attempt on the same destination, allowing updatedAt progression. */
export function samePipelineRun(
  overview: ForgePipelineDetail | undefined,
  section: ForgePipelineDetail | undefined,
) {
  return (
    !!overview &&
    !!section &&
    overview.run.id === section.run.id &&
    overview.run.url === section.run.url &&
    overview.destination === section.destination &&
    overview.run.sha === section.run.sha &&
    overview.run.attempt === section.run.attempt
  )
}
export function matchingPipelineSection(
  overview: ForgePipelineDetail | undefined,
  section: ForgePipelineDetail | undefined,
) {
  return (
    samePipelineRun(overview, section) &&
    !!overview &&
    !!section &&
    pipelineRevision(overview.run) === pipelineRevision(section.run)
  )
}
export function combinePipelineSections(
  overview: ForgePipelineDetail | undefined,
  jobs: ForgePipelineDetail | undefined,
  graph: ForgePipelineDetail | undefined,
): ForgePipelineDetail | undefined {
  if (!overview) return undefined
  const currentJobs = matchingPipelineSection(overview, jobs) ? jobs : undefined
  const currentGraph = matchingPipelineSection(overview, graph) ? graph : undefined
  return {
    ...overview,
    jobs: currentJobs?.jobs ?? [],
    next: currentJobs?.next,
    graph: currentGraph?.graph,
    graphNotice: currentGraph?.graphNotice,
  }
}
/** Retain same-run jobs and graph while a newer updatedAt revision loads on attempt-less providers. */
export function combinePipelineSectionsForDisplay(
  overview: ForgePipelineDetail | undefined,
  jobs: ForgePipelineDetail | undefined,
  graph: ForgePipelineDetail | undefined,
): ForgePipelineDetail | undefined {
  if (!overview) return undefined
  const exactJobs = matchingPipelineSection(overview, jobs)
  const displayJobs = exactJobs || samePipelineRun(overview, jobs) ? jobs : undefined
  const displayGraph =
    matchingPipelineSection(overview, graph) || samePipelineRun(overview, graph) ? graph : undefined
  return {
    ...overview,
    jobs: displayJobs?.jobs ?? [],
    next: exactJobs ? jobs?.next : undefined,
    graph: displayGraph?.graph,
    graphNotice: displayGraph?.graphNotice,
  }
}
export const forgeDefinitionsSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  items: mutableArray(
    mutableStruct({
      id,
      name: Schema.String,
      state: Schema.optional(Schema.String),
    }),
  ),
  next: Schema.optional(Schema.String),
  manual: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  hint: Schema.optional(Schema.String),
})
export const forgePipelineActionSchema = Schema.Union([
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('run'),
    definition: id,
    ref: id,
    inputs: refine(
      Schema.Record(
        maxValue(minValue(Schema.String, 1), 100),
        Schema.mutableKey(maxValue(Schema.String, 10000)),
      ),
      (v) => Object.keys(v).length <= 100,
      'Use at most 100 pipeline inputs',
    ).pipe(Schema.withDecodingDefaultType(Effect.sync(() => ({})))),
  }),
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('rerun'),
    id,
  }),
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('cancel'),
    id,
  }),
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('enable'),
    id,
  }),
  mutableStruct({
    ...forgeDestinationGuardFields,
    action: Schema.Literal('disable'),
    id,
  }),
])
export type ForgePipelineAction = Schema.Schema.Type<typeof forgePipelineActionSchema>
export const forgeWorkResultSchema = mutableStruct({
  id: Schema.optional(id),
  url: Schema.optional(url),
  message: Schema.String,
})
export type ForgeWorkResult = Schema.Schema.Type<typeof forgeWorkResultSchema>
