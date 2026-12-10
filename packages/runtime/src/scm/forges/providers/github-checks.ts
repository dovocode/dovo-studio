import { mutableStruct, mutableArray } from '@dovo/protocol'
import { urlSchema, decode } from '@dovo/protocol'
import { Schema } from 'effect'
import type { PullDetail } from '@dovo/protocol'
import { githubApi, type GithubJSON, type GithubLocation } from './github-api.js'
import { errorMessage } from '../../../errors.js'
const check = mutableStruct({
  id: Schema.Number.pipe(Schema.check(Schema.isFinite()))
    .pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
      ),
    )
    .pipe(Schema.check(Schema.isGreaterThan(0))),
  name: Schema.String,
  status: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  html_url: Schema.optional(Schema.NullOr(urlSchema())),
  details_url: Schema.optional(Schema.NullOr(urlSchema())),
  started_at: Schema.optional(Schema.NullOr(Schema.String)),
  completed_at: Schema.optional(Schema.NullOr(Schema.String)),
  output: Schema.optional(
    mutableStruct({
      summary: Schema.NullOr(Schema.String),
      text: Schema.optional(Schema.NullOr(Schema.String)),
      annotations_count: Schema.Number.pipe(Schema.check(Schema.isFinite()))
        .pipe(
          Schema.check(Schema.isInt()),
          Schema.check(
            Schema.isBetween({
              minimum: Number.MIN_SAFE_INTEGER,
              maximum: Number.MAX_SAFE_INTEGER,
            }),
          ),
        )
        .pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
    }),
  ),
})
const annotation = mutableStruct({
  path: Schema.String,
  start_line: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  end_line: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  annotation_level: Schema.String,
  message: Schema.String,
  title: Schema.optional(Schema.NullOr(Schema.String)),
})
export async function githubChecks(
  json: GithubJSON,
  repo: GithubLocation,
  headSha: string,
  includeAnnotations = true,
) {
  const pages = decode(
    mutableArray(
      mutableStruct({
        check_runs: mutableArray(check),
      }),
    ),
    await json([
      'api',
      '--hostname',
      repo.host,
      `${repo.path}/commits/${headSha}/check-runs?per_page=100`,
      '--paginate',
      '--slurp',
    ]),
  )
  const warnings: string[] = []
  const runs = pages.flatMap((page) => page.check_runs)
  const checks: PullDetail['checks'] = runs.map((run) => ({
    id: String(run.id),
    name: run.name,
    status: run.conclusion || run.status,
    ...(run.details_url || run.html_url
      ? {
          url: run.details_url || run.html_url || undefined,
        }
      : {}),
    ...(run.output?.summary
      ? {
          summary: run.output.summary,
        }
      : {}),
    ...(run.output?.text
      ? {
          details: run.output.text,
        }
      : {}),
    ...(run.started_at
      ? {
          startedAt: run.started_at,
        }
      : {}),
    ...(run.completed_at
      ? {
          completedAt: run.completed_at,
        }
      : {}),
  }))
  // Fetch annotations through a bounded 4-worker pool instead of fixed chunks so slow
  // checks never stall unrelated runs and checks without annotations do zero extra work.
  if (includeAnnotations) {
    const annotated = runs
      .map((run, index) => ({ run, index }))
      .filter(({ run }) => Boolean(run.output?.annotations_count))
    let cursor = 0
    const workers = Math.min(4, annotated.length)
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (;;) {
          const current = annotated[cursor++]
          if (!current) return
          const { run, index } = current
          try {
            const annotations = decode(
              mutableArray(mutableArray(annotation)),
              await githubApi(json, repo, `check-runs/${run.id}/annotations?per_page=100`, 'GET', [
                '--paginate',
                '--slurp',
              ]),
            ).flat()
            checks[index]!.annotations = annotations.map((item) => ({
              path: item.path,
              startLine: item.start_line,
              endLine: item.end_line,
              level: item.annotation_level,
              message: item.message,
              ...(item.title
                ? {
                    title: item.title,
                  }
                : {}),
            }))
            if (annotations.length < (run.output?.annotations_count ?? 0))
              warnings.push(`${run.name}: GitHub returned only part of this check’s annotations.`)
          } catch (error) {
            warnings.push(`${run.name} annotations: ${errorMessage(error)}`)
          }
        }
      }),
    )
  }
  return {
    checks,
    warnings,
  }
}
