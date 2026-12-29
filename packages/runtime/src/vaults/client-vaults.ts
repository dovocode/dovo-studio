import { randomUUID } from 'node:crypto'
import {
  clientVaultSchema,
  clientProofOfWorkReportSchema,
  decode,
  evaluateClientVaultBoundary,
  type ClientVault,
  type ClientVaultToolInput,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { now, required, type RuntimeRecordStore } from '../storage/runtime-records.js'

export function workStats(
  s: Services,
  periodStart: string,
  repositoryIds?: readonly string[],
  taskId?: string,
) {
  const tasks = s.store
    .get()
    .tasks.filter(
      (t) =>
        !t.example &&
        !t.replica &&
        (!taskId || taskId === t.id) &&
        (!repositoryIds || repositoryIds.includes(t.repositoryId)),
    )
  const ids = JSON.stringify(tasks.map((t) => t.id))
  const turns = s.db
    .prepare<
      [string, string],
      { totalTurns: number; estimatedSpendUsd: number; verifiedTurns: number }
    >(`SELECT COUNT(*) totalTurns,
    COUNT(*) FILTER(WHERE json_extract(value,'$.status')='completed' AND EXISTS(
      SELECT 1 FROM revision_checks c JOIN revision_check_outputs o ON c.id=o.check_id
      WHERE c.task_id=conversation_items.task_id AND c.revision=json_extract(value,'$.checkpoint.after')
      AND c.status='passed' AND c.verified_at>=json_extract(value,'$.startedAt')
      AND c.verified_at<=json_extract(value,'$.finishedAt'))) verifiedTurns,
    COALESCE(SUM(json_extract(value,'$.estimatedCostUsd')),0) estimatedSpendUsd FROM conversation_items
    WHERE kind='turn' AND task_id IN (SELECT value FROM json_each(?))
    AND COALESCE(json_extract(value,'$.finishedAt'),json_extract(value,'$.startedAt'))>=?`)
    .get(ids, periodStart)!
  const proofBundlesCount = s.db
    .prepare<
      [string, string],
      { count: number }
    >(`SELECT COUNT(DISTINCT revision) count FROM revision_checks
    WHERE task_id IN (SELECT value FROM json_each(?)) AND verified_at>=? AND status='passed'`)
    .get(ids, periodStart)!.count
  const shippedPrs = new Set(
    tasks.flatMap((t) =>
      t.pullStatus?.state === 'merged' && t.pullStatus.checkedAt >= periodStart
        ? [t.repositoryId + ':' + t.pullStatus.number]
        : [],
    ),
  ).size
  return { ...turns, proofBundlesCount, shippedPrs }
}

export class ClientVaults {
  private records
  constructor(store: RuntimeRecordStore) {
    this.records = store.collection('vault', clientVaultSchema)
  }
  forRepository(repositoryId: string) {
    return this.records.list().find((v) => v.repositoryIds.includes(repositoryId))
  }
  scope(repositoryId: string, vaultId?: string) {
    const source = this.forRepository(repositoryId)
    const target = vaultId ? this.records.require(vaultId) : source
    const boundary = evaluateClientVaultBoundary(source, target)
    if (!boundary.allowed || target?.id !== source?.id)
      throw new HttpError(403, 'Outside the project memory namespace')
    return { repositoryId, vaultId: source?.id }
  }
  create(name: string, repositoryIds: string[], strictIsolation = true) {
    if (!repositoryIds.length || repositoryIds.some((repo) => this.forRepository(repo)))
      throw new HttpError(409, 'Choose repositories without a vault')
    const id = randomUUID(),
      createdAt = now()
    return this.records.put(id, {
      id,
      name,
      slug: id,
      repositoryIds,
      strictIsolation,
      memoryNamespace: 'client:' + id,
      botIds: [],
      createdAt,
      updatedAt: createdAt,
    })
  }
  run(s: Services, cmd: ClientVaultToolInput, repository?: string) {
    const current = repository === undefined ? undefined : this.forRepository(repository)
    if (cmd.action === 'list')
      return { vaults: repository === undefined ? this.records.list() : current ? [current] : [] }
    if (cmd.action === 'create')
      return {
        vault: this.create(
          required(cmd.name, 'name'),
          required(cmd.repositoryIds, 'repositoryIds'),
          cmd.strictIsolation,
        ),
      }
    const vault = cmd.vaultId ? this.records.require(cmd.vaultId) : current
    if (repository !== undefined && vault?.id !== current?.id)
      throw new HttpError(403, 'Outside the current client vault')
    if (cmd.action === 'check_boundary')
      return evaluateClientVaultBoundary(
        vault,
        cmd.targetVaultId ? this.records.require(cmd.targetVaultId) : undefined,
      )
    if (!vault) throw new HttpError(404, 'Choose a client vault')
    if (cmd.action === 'read') return { vault }
    return { report: this.report(s, vault, cmd.periodDays ?? 7) }
  }
  report(s: Services, vault: ClientVault, days: number) {
    const periodEnd = now(),
      periodStart = new Date(Date.parse(periodEnd) - days * 86400000).toISOString()
    const stats = workStats(s, periodStart, vault.repositoryIds)
    const summaryMarkdown = [
      '# ' + vault.name,
      periodStart + ' to ' + periodEnd,
      stats.shippedPrs + ' merged pull requests',
      stats.proofBundlesCount + ' verified revisions',
      stats.totalTurns + ' turns',
      'Estimated spend $' + stats.estimatedSpendUsd.toFixed(2),
    ].join('\n\n')
    return decode(clientProofOfWorkReportSchema, {
      id: randomUUID(),
      vaultId: vault.id,
      vaultName: vault.name,
      periodStart,
      periodEnd,
      generatedAt: periodEnd,
      ...stats,
      summaryMarkdown,
    })
  }
}
