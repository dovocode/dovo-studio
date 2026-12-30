import { readFile, realpath } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import {
  detectFileOwnershipCollisions,
  type ArchitectureTwinNode,
  type IntentDiffGroup,
  type RedTeamFinding,
  type StackedPrSlice,
  type WorkingStatePacket,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import type { ExperimentRecord } from '../agent-tools/operation-store.js'
import { HttpError } from '../errors.js'
import { now, sha256 } from '../storage/runtime-records.js'
import { localGit } from '../scm/proof-ledger.js'

export function ownership(s: Services, repositoryId: string) {
  const active = s.store
    .get()
    .tasks.filter(
      (t) =>
        t.repositoryId === repositoryId && !t.archivedAt && !t.replica && t.status === 'running',
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const claims = active.flatMap((t) =>
    t.files.map((file) => ({
      filePath: file.path,
      taskId: t.id,
      taskTitle: t.title,
      repositoryId,
      mode: 'advisory' as const,
      claimedAt: t.history.latestTurn?.startedAt ?? t.createdAt,
    })),
  )
  return { claims, collisions: detectFileOwnershipCollisions(claims) }
}
export function handoff(s: Services, taskId: string): WorkingStatePacket {
  const t = s.store.task(taskId)
  return {
    taskId,
    goal: t.title.slice(0, 2000),
    lockedDecisions: t.statusCheckpoint?.summary ? [t.statusCheckpoint.summary.slice(0, 500)] : [],
    activeDiffSummary: t.files
      .map((f) => f.path)
      .join('\n')
      .slice(0, 4000),
    verifiedChecks: s.revisionChecks
      .listForTask(taskId)
      .filter((c) => c.status === 'passed' && c.revision === t.proofSummary?.revision)
      .map((c) => c.command.slice(0, 500)),
    rejectedHypotheses: [],
    openTodos: (t.nativeTodos ?? [])
      .filter((todo) => todo.status !== 'completed')
      .slice(0, 32)
      .map((todo) => todo.text.slice(0, 500)),
    preservedTerminalIds: s.terminals
      .list()
      .filter((t) => t.taskId === taskId && !t.exited)
      .slice(0, 16)
      .map((t) => t.id),
    createdAt: now(),
  }
}
export function complexity(s: Services, taskId: string) {
  const task = s.store.task(taskId),
    usage = task.turns?.at(-1)?.tokenUsage
  const retry = task.turns?.at(-1)?.status === 'failed'
  const count = task.files.length
  const tier = retry || count > 15 ? 'frontier' : count > 4 ? 'balanced' : count ? 'fast' : 'local'
  return {
    taskId,
    recommendedTier: tier,
    estimatedSavingsPct: 0,
    escalatedOnRetry: retry,
    rationale: retry ? 'Previous turn failed' : count + ' modified files',
    promptCacheHitRatio: usage
      ? (usage.cacheRead ?? 0) / Math.max(1, (usage.cacheRead ?? 0) + usage.input)
      : undefined,
  }
}
const categories = ['contract', 'config', 'runtime', 'ui', 'tests', 'cleanup'] as const
function classify(path: string): IntentDiffGroup['category'] {
  if (/(tests?\/|\.(test|spec)\.)/.test(path)) return 'tests'
  if (/(protocol|contracts?|schema|migration)/.test(path)) return 'contract'
  if (/(config|\.json$|\.ya?ml$|\.lock$)/.test(path)) return 'config'
  if (/(\.tsx$|\.css$|\/ui\/|mobile|web\/)/.test(path)) return 'ui'
  if (/\.(md|txt)$/.test(path)) return 'cleanup'
  return 'runtime'
}
export function planDiff(
  paths: string[],
  proofStatus: IntentDiffGroup['proofStatus'] = 'unverified',
) {
  const groups: IntentDiffGroup[] = []
  for (const category of categories) {
    const files = paths.filter((path) => classify(path) === category)
    for (let i = 0; i < files.length; i += 100) {
      const slice = files.slice(i, i + 100)
      groups.push({
        id: category + '-' + i,
        title: category,
        category,
        summary: slice.length + ' files',
        files: slice,
        callerCount: 0,
        blastRadiusScore: Math.min(100, slice.length * 5 + (category === 'contract' ? 40 : 0)),
        proofStatus,
        foldedByDefault: category === 'cleanup',
      })
    }
  }
  const slices: StackedPrSlice[] = groups.map((g, i) => ({
    order: i + 1,
    branchName: 'dovo/' + g.id,
    title: g.title,
    files: g.files,
    dependsOnOrder: i || undefined,
    compilesCleanly: false,
  }))
  return { groups, slices }
}
export function reviewFindings(paths: readonly string[], experiment?: ExperimentRecord) {
  const findings: RedTeamFinding[] = []
  if (!paths.length || !experiment || experiment.passed) return findings
  const changed = new Set(paths)
  for (const message of experiment.failureSignatures) {
    const location = /^(.*?):(\d*):/.exec(message)
    const filePath = location?.[1]?.replace(/^\.\//, '') || paths[0]
    if (!changed.has(filePath)) continue
    findings.push({
      id: sha256(filePath + message),
      filePath,
      line: location?.[2] ? Number(location[2]) : undefined,
      severity: 'high',
      category: 'bug',
      title: 'Verification failed',
      reproSummary: message.slice(0, 2000),
      reviewerModel: 'recorded verification',
      executableExploitVerified: false,
    })
  }
  return findings
}
const pkgSchema = z.object({
  name: z.string().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
})
export async function architecture(root: string): Promise<ArchitectureTwinNode[]> {
  const files = (await localGit(root, 'ls-files', '-z', '--', 'package.json', '*/package.json'))
    .split('\0')
    .filter(Boolean)
    .slice(0, 300)
  const base = await realpath(root)
  const packages: { id: string; dir: string; deps: string[] }[] = []
  for (const file of files) {
    const path = await realpath(join(base, file)).catch(() => undefined)
    if (!path || relative(base, path).startsWith('..' + sep)) continue
    const pkg = pkgSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    packages.push({
      id: pkg.name ?? dirname(file),
      dir: dirname(file),
      deps: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies }),
    })
  }
  const log = (await localGit(root, 'log', '-50', '--name-only', '--format=')).split('\n')
  return packages.map((p) => {
    const deps = p.deps.filter((id) => packages.some((other) => other.id === id))
    return {
      id: p.id,
      label: p.dir,
      kind: 'package',
      churnCount: log.filter((path) => path.startsWith(p.dir + '/')).length,
      blastRadius: packages.filter((other) => other.deps.includes(p.id)).length,
      dependencies: deps,
      layerViolation:
        p.dir.startsWith('packages/') &&
        packages.some((other) => deps.includes(other.id) && other.dir.startsWith('apps/')),
    }
  })
}
export function migrationWaves(nodes: Pick<ArchitectureTwinNode, 'id' | 'dependencies'>[]) {
  const pending = new Map(nodes.map((n) => [n.id, n.dependencies]))
  const waves: string[][] = []
  while (pending.size) {
    const ready = [...pending]
      .filter(([, deps]) => !deps.some((d) => pending.has(d)))
      .map(([id]) => id)
      .sort()
    if (!ready.length) break
    waves.push(ready)
    for (const id of ready) pending.delete(id)
  }
  return { waves, blocked: [...pending.keys()].sort() }
}
export function lockstep(nodes: ArchitectureTwinNode[], paths: string[]) {
  const touched = new Set(
    nodes.filter((n) => paths.some((p) => p.startsWith(n.label + '/'))).map((n) => n.id),
  )
  const drift = nodes.flatMap((node) => {
    const changed = node.dependencies.filter((dep) => touched.has(dep))
    return changed.length && !touched.has(node.id)
      ? [{ consumer: node.id, changedDependencies: changed }]
      : []
  })
  return { drift, requiresReview: drift.length > 0 }
}
export function stateModel(input: string) {
  const states = [...input.matchAll(/['"]([a-zA-Z0-9_]+)['"]/g)].map((m) => m[1])
  if (states.length < 2) throw new HttpError(400, 'Provide a quoted state union in target')
  return {
    states,
    initial: states[0],
    source:
      'export const states = ' +
      JSON.stringify(states) +
      ' as const\nexport type State = typeof states[number]\nexport const allowed = (from: State, to: State, edges: readonly [State,State][]) => edges.some(([a,b]) => a===from && b===to)\n',
    cases: states.flatMap((from) => states.map((to) => ({ from, to }))),
  }
}
