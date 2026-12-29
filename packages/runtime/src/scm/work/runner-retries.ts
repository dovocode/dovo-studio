import type Database from 'better-sqlite3'
import type { ForgePipelineDetail } from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import { z } from 'zod'

const policy = z.object({
  sha: z.string(),
  url: z.string(),
  jobName: z.string(),
  label: z.string(),
  lastJobId: z.string(),
  attempt: z.number(),
  left: z.number(),
  expires: z.number(),
  stopped: z.boolean(),
})
export type RunnerRetryScope = { taskId: string; repositoryId: string; runId: string }

export function runnerTarget(detail: ForgePipelineDetail, jobId: string) {
  const { run, jobs, graph } = detail
  const job = jobs.find((j) => j.id === jobId)
  if (
    run.status !== 'failure' ||
    !run.attempt ||
    !run.sha ||
    detail.next ||
    !job?.unavailableRunner ||
    job.runner ||
    job.steps?.length !== 0 ||
    job.status !== 'cancelled' ||
    jobs.filter((j) => j.name === job.name).length !== 1 ||
    jobs.some((j) => j.status === 'failure' || j.steps?.some((step) => step.status === 'failure'))
  )
    throw new HttpError(
      409,
      'Retry stopped. This attempt does not confirm a single matching job blocked by runner capacity.',
    )
  const affected = new Set(graph?.filter((n) => n.jobIds.includes(jobId)).map((n) => n.id))
  if (graph)
    for (let i = 0; i < graph.length; i++) {
      const size = affected.size
      for (const node of graph) if (node.needs.some((id) => affected.has(id))) affected.add(node.id)
      if (affected.size === size) break
    }
  const dependencies = graph
    ?.filter((n) => affected.has(n.id) && !n.jobIds.includes(jobId))
    .map((n) => n.name)
  return {
    url: run.url,
    sha: run.sha,
    attempt: run.attempt,
    jobName: job.name,
    label: job.unavailableRunner,
    jobId,
    dependencies: dependencies?.length
      ? dependencies
      : ['Not confirmed. All dependent jobs may run.'],
  }
}

export class RunnerRetries {
  constructor(private db: Database.Database) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS runner_retries (task TEXT, repo TEXT, run TEXT, value TEXT NOT NULL, PRIMARY KEY(task,repo,run))',
    )
  }
  read({ taskId, repositoryId, runId }: RunnerRetryScope) {
    const row = this.db
      .prepare('SELECT value FROM runner_retries WHERE task=? AND repo=? AND run=?')
      .pluck()
      .get(taskId, repositoryId, runId)
    return typeof row === 'string' ? policy.parse(JSON.parse(row)) : undefined
  }
  stopMatching(taskId: string, matches: (scope: RunnerRetryScope & { url: string }) => boolean) {
    const rows = this.db
      .prepare(
        "SELECT repo AS repositoryId,run AS runId,json_extract(value,'$.url') AS url FROM runner_retries WHERE task=? AND json_extract(value,'$.left') > 0",
      )
      .all(taskId)
    for (const raw of rows) {
      const row = z
        .object({ repositoryId: z.string(), runId: z.string(), url: z.string() })
        .parse(raw)
      const scope = { ...row, taskId }
      if (matches(scope)) this.stop(scope)
    }
  }
  stop(scope: RunnerRetryScope) {
    this.db
      .prepare(
        "UPDATE runner_retries SET value=json_set(value, '$.stopped',json('true'),'$.left',0) WHERE task=? AND repo=? AND run=?",
      )
      .run(scope.taskId, scope.repositoryId, scope.runId)
  }
  /** Reserve before POST. An interrupted or uncertain request must not be replayed. */
  reserve(
    scope: RunnerRetryScope,
    target: ReturnType<typeof runnerTarget>,
    approval?: { limit: number; expires: number },
  ) {
    return this.db
      .transaction(() => {
        const prior = this.read(scope)
        if (
          prior &&
          (prior.stopped ||
            prior.left <= 0 ||
            prior.expires <= Date.now() ||
            prior.attempt + 1 !== target.attempt ||
            prior.lastJobId === target.jobId ||
            prior.sha !== target.sha ||
            prior.url !== target.url ||
            prior.label !== target.label ||
            prior.jobName !== target.jobName)
        )
          throw new HttpError(
            409,
            'Retry allowance stopped, expired, exhausted or mismatched. Check the current run.',
          )
        if (
          !prior &&
          (!approval || approval.limit < 1 || approval.limit > 3 || approval.expires <= Date.now())
        )
          throw new HttpError(403, 'A current human approval is required.')
        const next = policy.parse({
          ...target,
          lastJobId: target.jobId,
          stopped: false,
          left: (prior?.left ?? approval!.limit) - 1,
          expires: prior?.expires ?? approval!.expires,
        })
        this.db
          .prepare('INSERT OR REPLACE INTO runner_retries VALUES(?,?,?,?)')
          .run(scope.taskId, scope.repositoryId, scope.runId, JSON.stringify(next))
        return next
      })
      .immediate()
  }
}
