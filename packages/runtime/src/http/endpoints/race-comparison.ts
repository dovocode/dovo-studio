import { Schema } from 'effect'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  decode,
  pairedCheckRequestSchema,
  raceComparisonRequestSchema,
  raceComparisonResponseSchema,
  type RaceComparison,
  type ModelRaceResult,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import {
  isEligibleSourceFile,
  isGitTreeId,
  regressionIsolationEnabled,
  pythonChecksEnabled,
  sameNodeTests,
  testGitTree,
} from '../../jobs/isolate-regression.js'
import type { Services } from '../../services.js'

const active = new WeakSet<Services>()

function checkpoints(s: Services, raceId: string) {
  const tasks = s.store
    .get()
    .tasks.filter((t) => t.raceId === raceId && !t.archived && !t.archivedAt)
  if (tasks.length < 2 || tasks.length > 4) return
  const repo = s.store.get().repositories.find((r) => r.id === tasks[0]!.repositoryId)
  if (!repo?.path || repo.kind || repo.archived) return
  const candidates = []
  for (const task of tasks) {
    if (
      task.repositoryId !== repo.id ||
      task.execution !== 'worktree' ||
      (task.status !== 'review' && task.status !== 'done')
    )
      return
    const turns = s.store.task(task.id).turns
    const before = turns?.[0]?.checkpoint?.before
    const last = turns?.at(-1)
    const check = last?.checkpoint
    if (
      !before ||
      !isGitTreeId(before) ||
      !last ||
      last.status !== 'completed' ||
      !check?.after ||
      !isGitTreeId(check.after) ||
      check.omitted.length ||
      check.error ||
      check.sharedCheckout ||
      check.restorePending ||
      check.undone ||
      check.linked?.length
    )
      return
    candidates.push({ taskId: task.id, turnId: last.id, revision: check.after, before })
  }
  const base = candidates[0]!.before
  if (!candidates.every((c) => c.before === base)) return
  return { cwd: repo.path, base, candidates }
}

type RaceCheckpoints = NonNullable<ReturnType<typeof checkpoints>>

function matchesCheckpoints(comparison: RaceComparison, current: RaceCheckpoints | undefined) {
  return (
    current &&
    comparison.baseline.revision === current.base &&
    comparison.candidates.length === current.candidates.length &&
    current.candidates.every((c) =>
      comparison.candidates.some(
        (r) => r.taskId === c.taskId && r.turnId === c.turnId && r.revision === c.revision,
      ),
    )
  )
}

async function runComparison(input: RaceCheckpoints, signal: AbortSignal): Promise<RaceComparison> {
  const { cwd, base } = input
  const baseline = await testGitTree(cwd, base, signal)
  if (baseline.incomplete)
    throw new HttpError(422, 'The baseline has skipped, cancelled or pending tests.')
  const candidates: RaceComparison['candidates'] = []
  for (const { taskId, turnId, revision } of input.candidates) {
    const candidate = { taskId, turnId, revision }
    signal.throwIfAborted()
    try {
      const diff = await promisify(execFile)(
        'git',
        ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', base, revision],
        { cwd, signal, timeout: 10000, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } },
      )
      if (diff.stdout.split('\0').some((path) => path && !isEligibleSourceFile(path))) {
        candidates.push({ ...candidate, status: 'changed-inputs' })
        continue
      }
      const result = await testGitTree(cwd, revision, signal)
      if (result.incomplete || !sameNodeTests(baseline, result)) {
        candidates.push({ ...candidate, status: 'different-tests' })
        continue
      }
      candidates.push({
        ...candidate,
        status: result.failed ? 'failed' : 'passed',
        passed: result.passed,
        failed: result.failed,
      })
    } catch {
      signal.throwIfAborted()
      candidates.push({ ...candidate, status: 'unavailable' })
    }
  }
  return {
    checkedAt: new Date().toISOString(),
    baseline: { revision: base, passed: baseline.passed, failed: baseline.failed },
    candidates,
  }
}

const waiting = new WeakMap<Services, Set<string>>()

const pendingPrefix = 'race-pending:'
const jobSchema = Schema.Struct({
  deadline: Schema.Int,
  turns: Schema.Array(Schema.Struct({ id: Schema.String, turnId: Schema.String })),
})
type Job = typeof jobSchema.Type

export function resumeRaceChecks(s: Services) {
  const jobs = s.db
    .prepare<[string], { id: string; value: string }>(
      'SELECT id,value FROM documents WHERE id GLOB ? ORDER BY rowid',
    )
    .all(pendingPrefix + '*')
  for (const { id, value } of jobs) {
    try {
      const job = decode(jobSchema, JSON.parse(value))
      if (
        regressionIsolationEnabled() &&
        job.deadline > Date.now() &&
        job.turns.length >= 2 &&
        job.turns.length <= 4 &&
        new Set(job.turns.map((t) => t.id)).size === job.turns.length
      ) {
        void schedule(s, id.slice(pendingPrefix.length), Promise.resolve(job))
        continue
      }
    } catch {
      // A damaged record must never start work or block startup.
    }
    s.db.prepare('DELETE FROM documents WHERE id=?').run(id)
  }
}

export function compareFirstTurns(
  s: Services,
  { raceId, tasks }: ModelRaceResult,
  started: Promise<unknown>,
) {
  return schedule(
    s,
    raceId,
    started.then(() => {
      const job: Job = {
        deadline: Date.now() + 15 * 60000,
        turns: tasks.map(({ id }) => {
          const task = s.store.taskSummary(id)
          const turnId = task.history.latestTurn?.id ?? task.activeRunId
          if (!turnId) throw new Error('Missing initial turn')
          return { id, turnId }
        }),
      }
      s.db
        .prepare('INSERT INTO documents (id,value) VALUES (?,?)')
        .run(pendingPrefix + raceId, JSON.stringify(job))
      return job
    }),
  )
}

// Never resubmit the prompts. Only the original turns may authorize a resumed check.
async function schedule(s: Services, raceId: string, ready: Promise<Job>) {
  const pending = waiting.get(s) ?? new Set<string>()
  waiting.set(s, pending)
  pending.add(raceId)
  const finish = s.pushNotifications.deferRaceCompletions(raceId)
  const signal = s.acpController.signal
  let comparison: RaceComparison | undefined
  try {
    const { turns, deadline } = await ready
    signal.throwIfAborted()
    await Promise.all(
      turns.map((t) => s.tasks.waitUntilIdle(t.id, Math.max(0, deadline - Date.now()))),
    )
    while (active.has(s) && Date.now() < deadline) await delay(250, undefined, { signal })
    if (signal.aborted || Date.now() >= deadline || !regressionIsolationEnabled()) return
    for (const { id, turnId } of turns) {
      const task = s.store.taskSummary(id)
      if (
        task.raceId !== raceId ||
        task.history.turns !== 1 ||
        task.history.latestTurn?.id !== turnId
      )
        return
    }
    comparison = (await checkAndSave(s, raceId, turns.length)).comparison
  } catch {
    // Release ordinary notifications and leave manual checks available on failure.
  } finally {
    pending.delete(raceId)
    if (!signal.aborted) {
      s.db.prepare('DELETE FROM documents WHERE id=?').run(pendingPrefix + raceId)
      finish(comparison)
    }
  }
}

export async function compareModelRace(s: Services, raw: unknown) {
  if (!regressionIsolationEnabled())
    throw new HttpError(403, 'Offline Node checks are disabled on this computer.')
  const { raceId, action } = decode(raceComparisonRequestSchema, raw)
  if (waiting.get(s)?.has(raceId)) {
    if (action === 'read') return { pending: true as const }
    throw new HttpError(409, 'This comparison is already scheduled.')
  }
  if (action === 'read') {
    const key = 'race-comparison:' + raceId
    const saved = s.db.prepare('SELECT value FROM documents WHERE id=?').pluck().get(key)
    if (typeof saved !== 'string') return {}
    const { comparison } = decode(raceComparisonResponseSchema, JSON.parse(saved))
    if (!comparison || !matchesCheckpoints(comparison, checkpoints(s, raceId))) return {}
    return { comparison }
  }
  return checkAndSave(s, raceId)
}

async function checkAndSave(s: Services, raceId: string, expectedCount?: number) {
  const key = 'race-comparison:' + raceId
  if (active.has(s)) throw new HttpError(409, 'Another offline check is running on this computer.')
  const input = checkpoints(s, raceId)
  if (!input || (expectedCount && input.candidates.length !== expectedCount))
    throw new HttpError(
      409,
      'Finish the race turns with a shared starting checkpoint in one project before comparing.',
    )
  active.add(s)
  try {
    const comparison = await runComparison(
      input,
      AbortSignal.any([s.acpController.signal, AbortSignal.timeout(135000)]),
    ).catch((error: unknown) => {
      if (error instanceof HttpError) throw error
      throw new HttpError(
        422,
        'Could not compare Node tests. Check the local Docker image, saved trees and dependency-free test setup.',
      )
    })
    s.acpController.signal.throwIfAborted()
    if (!matchesCheckpoints(comparison, checkpoints(s, raceId)))
      throw new HttpError(409, 'The race changed during comparison. Run the tests again.')
    s.db.transaction(() => {
      s.db
        .prepare('INSERT OR REPLACE INTO documents (id,value) VALUES (?,?)')
        .run(key, JSON.stringify({ comparison }))
      s.db.prepare('DELETE FROM documents WHERE id=?').run(pendingPrefix + raceId)
    })()
    return { comparison }
  } finally {
    active.delete(s)
  }
}

// A paired client sends only the tree identity. The target must already own the exact files.
export async function runPairedCheckpointCheck(s: Services, raw: unknown) {
  if (!regressionIsolationEnabled())
    throw new HttpError(403, 'Offline Node checks are disabled on this computer.')
  const { repositoryId, revision, runtimeId } = decode(pairedCheckRequestSchema, raw)
  if (runtimeId !== s.runtimeId || !isGitTreeId(revision))
    throw new HttpError(409, 'Check the selected computer and checkpoint.')
  const repo = s.store.get().repositories.find((r) => r.id === repositoryId)
  if (!repo?.path || repo.archived || repo.kind)
    throw new HttpError(409, 'Choose an available Git project.')
  if (active.has(s)) throw new HttpError(409, 'Another offline check is running on this computer.')
  active.add(s)
  try {
    const { stdout } = await promisify(execFile)('git', ['rev-parse', '--verify', 'HEAD^{tree}'], {
      cwd: repo.path,
      timeout: 5000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
    })
    if (stdout.trim() !== revision)
      throw new HttpError(
        409,
        'The selected project HEAD differs from this checkpoint. No tests ran.',
      )
    return await checkpointCounts(s, repo.path, revision)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(
      422,
      'Check the local Git data, Docker image and dependency-free Node tests.',
    )
  } finally {
    active.delete(s)
  }
}

async function checkpointCounts(
  s: Services,
  cwd: string,
  revision: string,
  runner: 'all' | 'python' = 'all',
) {
  const { passed, failed, incomplete, names } = await testGitTree(
    cwd,
    revision,
    AbortSignal.any([s.acpController.signal, AbortSignal.timeout(35000)]),
    runner,
  )
  return {
    runtimeId: s.runtimeId,
    revision,
    passed,
    failed,
    incomplete,
    suite: createHash('sha256').update(JSON.stringify(names)).digest('hex'),
  }
}

export async function diagnoseCheckpoint(
  s: Services,
  cwd: string,
  revision: string,
  runner: 'all' | 'python' = 'all',
) {
  if (runner === 'python' ? !pythonChecksEnabled() : !regressionIsolationEnabled())
    throw new HttpError(403, 'Offline checks for this language are disabled on this computer.')
  if (active.has(s)) throw new HttpError(409, 'Another offline check is running on this computer.')
  active.add(s)
  try {
    return await checkpointCounts(s, cwd, revision, runner)
  } catch {
    throw new HttpError(422, 'Could not test this checkpoint in offline Docker.')
  } finally {
    active.delete(s)
  }
}
