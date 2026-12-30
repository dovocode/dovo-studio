import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  clientVaultSchema,
  evaluateClientVaultBoundary,
  type ClientVaultToolInput,
  type Repository,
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
  constructor(private readonly store: RuntimeRecordStore) {
    this.records = store.collection('vault', clientVaultSchema)
  }
  private ensureIsolationRoot(vaultId: string): string {
    const root = join(this.store.directory, 'vaults', vaultId)
    mkdirSync(join(root, 'home'), { recursive: true, mode: 0o700 })
    mkdirSync(join(root, 'tmp'), { recursive: true, mode: 0o700 })
    mkdirSync(join(root, 'config'), { recursive: true, mode: 0o700 })
    mkdirSync(join(root, 'cache'), { recursive: true, mode: 0o700 })
    const manifestPath = join(root, 'vault.json')
    if (!existsSync(manifestPath)) {
      writeFileSync(
        manifestPath,
        JSON.stringify({ vaultId, createdAt: now(), isolation: 'filesystem-root' }, null, 2),
        { mode: 0o600 },
      )
    }
    return root
  }
  private shellEnv(vaultId: string, root: string) {
    return {
      TMPDIR: join(root, 'tmp'),
      XDG_CACHE_HOME: join(root, 'cache'),
      DOVO_CLIENT_VAULT_ID: vaultId,
      DOVO_CLIENT_VAULT_ROOT: root,
    }
  }
  isolatedEnv(vaultId: string): Record<string, string> {
    const vault = this.records.require(vaultId)
    const root = vault.isolationRoot ?? this.ensureIsolationRoot(vault.id)
    return {
      ...this.shellEnv(vault.id, root),
      HOME: join(root, 'home'),
      XDG_CONFIG_HOME: join(root, 'config'),
    }
  }
  shellEnvForRepository(repositoryId?: string): Record<string, string> | undefined {
    if (!repositoryId) return
    const vault = this.forRepository(repositoryId)
    if (!vault?.strictIsolation) return
    return this.shellEnv(vault.id, this.ensureIsolationRoot(vault.id))
  }
  assertPathInVault(
    vaultId: string,
    candidatePath: string,
    allowedRepositoryRoots: readonly string[] = [],
  ): string {
    const vault = this.records.require(vaultId)
    const isolationRoot = vault.isolationRoot ?? this.ensureIsolationRoot(vault.id)
    const resolvedTarget = existsSync(candidatePath)
      ? realpathSync(candidatePath)
      : resolve(candidatePath)
    const allowedRoots = [isolationRoot, ...allowedRepositoryRoots].map((dir) =>
      existsSync(dir) ? realpathSync(dir) : resolve(dir),
    )
    const inside = allowedRoots.some((root) => {
      const rel = relative(root, resolvedTarget)
      return rel === '' || (!isAbsolute(rel) && !rel.startsWith('..' + sep) && rel !== '..')
    })
    if (!inside) {
      throw new HttpError(403, `Path escapes isolated client vault ${vault.name}.`)
    }
    return resolvedTarget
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
  globalSearchScopes(repositories: readonly Repository[]) {
    const vaults = new Map(
      this.records.list().flatMap((vault) => vault.repositoryIds.map((id) => [id, vault] as const)),
    )
    return repositories.flatMap(({ id, path, archived, kind }) => {
      const vault = vaults.get(id)
      if (archived || kind === 'scratch' || vault?.strictIsolation) return []
      return [{ scope: { repositoryId: id, vaultId: vault?.id }, root: path }]
    })
  }
  create(name: string, repositoryIds: string[], strictIsolation = true) {
    if (!repositoryIds.length || repositoryIds.some((repo) => this.forRepository(repo)))
      throw new HttpError(409, 'Choose repositories without a vault')
    const id = randomUUID(),
      createdAt = now()
    const isolationRoot = this.ensureIsolationRoot(id)
    return this.records.put(id, {
      id,
      name,
      slug: id,
      repositoryIds,
      strictIsolation,
      memoryNamespace: 'client:' + id,
      isolationRoot,
      botIds: [],
      createdAt,
      updatedAt: createdAt,
    })
  }
  run(cmd: ClientVaultToolInput, repository?: string) {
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
    if (cmd.action === 'isolation_status') {
      const isolationRoot = vault.isolationRoot ?? this.ensureIsolationRoot(vault.id)
      return {
        vaultId: vault.id,
        name: vault.name,
        strictIsolation: vault.strictIsolation,
        isolationRoot,
        exists: existsSync(isolationRoot),
        env: this.isolatedEnv(vault.id),
        repositoryIds: vault.repositoryIds,
      }
    }
    if (cmd.action === 'read') return { vault }
    throw new HttpError(400, 'Unknown client vault operation')
  }
}
