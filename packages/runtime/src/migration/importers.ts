import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import {
  classifyBotImportPath,
  decode,
  dovoRepoConfigSchema,
  hasExecutableRepoScripts,
  SCRATCH_PROJECT_ID,
  validateSharedDirectoryPath,
  workspaceMigrationPlanSchema,
  type BotImportPlan,
  type DovoRepoConfig,
  type Repository,
  type WorkspaceMigrationPlan,
  type WorkspaceMigrationSource,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { parseSimpleDovoYaml } from '../scm/repositories/repo-config-store.js'
import {
  findBotFolders,
  importBotRoutines,
  importedBotResources,
  requireImportableRoutines,
  scanLocalBotImport,
} from '../agents/tasks/bot-import.js'
import type { Services } from '../services.js'

type BotSource = { folder: string; plan: BotImportPlan }

/** Scan every Bot in the workspace on its own, so Bots never share identity or instructions. */
function scanWorkspaceBots(root: string): {
  bots: BotSource[]
  fingerprint?: string
  leftBehind: { path: string; reason: string }[]
} {
  const botsDir = join(root, 'bots')
  const single = (dir: string) => {
    const plan = scanLocalBotImport(dir)
    return {
      bots: [{ folder: relative(root, dir), plan }],
      fingerprint: plan.sourceFingerprint,
      leftBehind: plan.staysBehind.map((item) => ({ path: item.sourcePath, reason: item.reason })),
    }
  }
  if (!existsSync(botsDir) || !statSync(botsDir).isDirectory())
    return existsSync(join(root, 'bot.json')) ? single(root) : { bots: [], leftBehind: [] }
  const folders = findBotFolders(botsDir)
  // One Bot owns everything in `bots/`, which also keeps receipts of earlier imports valid.
  if (folders.length <= 1) return single(botsDir)

  const inBots = (dir: string, path: string) => join(relative(root, dir), path).replace(/\\/g, '/')
  const bots = folders.map((dir) => ({
    folder: relative(root, dir),
    plan: scanLocalBotImport(dir, { excludeFolders: folders.filter((other) => other !== dir) }),
  }))
  const shared = folders.includes(botsDir)
    ? undefined
    : scanLocalBotImport(botsDir, { excludeFolders: folders })
  const hash = createHash('sha256')
  for (const { folder, plan } of bots) hash.update(`${folder}\0${plan.sourceFingerprint}\n`)
  return {
    bots,
    fingerprint: hash.digest('hex'),
    leftBehind: [
      ...folders.flatMap((dir, index) =>
        bots[index]!.plan.staysBehind.map((item) => ({
          path: inBots(dir, item.sourcePath),
          reason: item.reason,
        })),
      ),
      ...(shared?.staysBehind ?? []).map((item) => ({
        path: inBots(botsDir, item.sourcePath),
        reason: item.reason,
      })),
      ...(shared?.comesOver ?? []).map((item) => ({
        path: inBots(botsDir, item.sourcePath ?? item.label),
        reason: 'Shared file outside a Bot folder. Copy it into each Bot that needs it.',
      })),
    ],
  }
}

/** Guided workspace migration scanner for Orca (`orca.yaml`, bots, automations) and Conductor.
 * Hard-refuses credentials/keys/.env/auth DBs, maps `orca.yaml` -> untrusted `dovo.yaml`,
 * imports schedules paused, and links existing Git checkouts in place. */
export function scanWorkspaceMigration(
  directoryPath: string,
  preferredSource?: WorkspaceMigrationSource,
): WorkspaceMigrationPlan {
  return scanWorkspace(directoryPath, preferredSource).plan
}

function scanWorkspace(
  directoryPath: string,
  preferredSource?: WorkspaceMigrationSource,
): { plan: WorkspaceMigrationPlan; bots: BotSource[] } {
  const root = resolve(directoryPath)
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new HttpError(400, 'Choose an existing local workspace directory to scan.')
  }

  const orcaYamlPath = existsSync(join(root, 'orca.yaml'))
    ? join(root, 'orca.yaml')
    : existsSync(join(root, 'orca.yml'))
      ? join(root, 'orca.yml')
      : undefined
  const conductorConfigPath = existsSync(join(root, 'conductor.json'))
    ? join(root, 'conductor.json')
    : undefined

  const source: WorkspaceMigrationSource =
    preferredSource ?? (orcaYamlPath ? 'orca' : conductorConfigPath ? 'conductor' : 'orca')

  const comesOver: string[] = []
  const converted: string[] = []
  const staysBehind: { path: string; reason: string }[] = []
  const hash = createHash('sha256')
  let convertedDovoConfig: DovoRepoConfig | undefined

  if (existsSync(join(root, '.git'))) {
    comesOver.push('Existing Git repository linked in place (files stay untouched on disk).')
  }

  if (orcaYamlPath) {
    const raw = readFileSync(orcaYamlPath, 'utf8')
    hash.update(`orca.yaml\0${raw}`)
    const parsed = parseSimpleDovoYaml(raw)
    const rawWorktree = parsed.worktree as { sharedDirectories?: string[] } | undefined
    const safeShared: string[] = []
    for (const dir of rawWorktree?.sharedDirectories ?? []) {
      const check = validateSharedDirectoryPath(dir)
      if (check.valid) safeShared.push(check.normalized)
      else staysBehind.push({ path: dir, reason: check.reason })
    }
    convertedDovoConfig = decode(dovoRepoConfigSchema, {
      version: 1,
      ...(parsed.scripts ? { scripts: parsed.scripts } : {}),
      ...(parsed.setupAgentStartupPolicy
        ? { setupAgentStartupPolicy: parsed.setupAgentStartupPolicy }
        : {}),
      ...(safeShared.length ? { worktree: { sharedDirectories: safeShared } } : {}),
      ...(Array.isArray(parsed.defaultTabs) ? { defaultTabs: parsed.defaultTabs } : {}),
    })
    converted.push('Mapped orca.yaml -> dovo.yaml (scripts stay untrusted until human review).')
  } else if (conductorConfigPath) {
    const raw = readFileSync(conductorConfigPath, 'utf8')
    hash.update(`conductor.json\0${raw}`)
    const parsed = JSON.parse(raw) as { setupScript?: string; archiveScript?: string }
    convertedDovoConfig = decode(dovoRepoConfigSchema, {
      version: 1,
      scripts: {
        ...(parsed.setupScript ? { setup: parsed.setupScript } : {}),
        ...(parsed.archiveScript ? { archive: parsed.archiveScript } : {}),
      },
    })
    converted.push('Mapped conductor.json scripts -> dovo.yaml (untrusted until human review).')
  }

  // Scan top-level files for secret refusal & cloud relay exclusions
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const rel = relative(root, join(root, entry.name)).replace(/\\/g, '/')
    const size = statSync(join(root, entry.name)).size
    const check = classifyBotImportPath(rel, size)
    if (!check.allowed) {
      staysBehind.push({ path: rel, reason: check.reason })
      continue
    }
    if (/cloud-relay|orca-cloud/i.test(entry.name)) {
      staysBehind.push({
        path: rel,
        reason: 'Cloud relay configs are excluded; Dovo uses local-first connectors.',
      })
    }
  }

  const { bots, fingerprint: botFingerprint, leftBehind } = scanWorkspaceBots(root)
  staysBehind.push(...leftBehind)
  if (botFingerprint) hash.update(botFingerprint)
  for (const { plan } of bots)
    comesOver.push(`Bot "${plan.suggestedName}" (${plan.skills.length} skill(s))`)
  const pausedRoutinesCount = bots.reduce((count, { plan }) => count + plan.routines.length, 0)
  if (pausedRoutinesCount > 0)
    converted.push(`${pausedRoutinesCount} routine(s) imported paused (enabled: false).`)
  // Without content to identify it, a workspace is identified by its location.
  if (!orcaYamlPath && !conductorConfigPath && !botFingerprint)
    hash.update(`path\0${realpathSync(root)}`)

  const plan = decode(workspaceMigrationPlanSchema, {
    source,
    sourcePath: root,
    sourceFingerprint: hash.digest('hex'),
    ...(convertedDovoConfig ? { convertedDovoConfig } : {}),
    scriptsUntrustedUntilReviewed: convertedDovoConfig
      ? hasExecutableRepoScripts(convertedDovoConfig)
      : false,
    comesOver: comesOver.slice(0, 100),
    converted: converted.slice(0, 100),
    staysBehind: staysBehind.slice(0, 200),
    pausedRoutinesCount,
  })
  return { plan, bots }
}

export interface WorkspaceMigrationCommitResult {
  plan: WorkspaceMigrationPlan
  alreadyImported: boolean
  repositoryId?: string
  repositoryName?: string
  /** The first imported Bot. */
  botId?: string
  botIds: string[]
  pausedRoutinesCreated: number
  scriptsUntrustedUntilReviewed: boolean
}

type MigrationReceipt = {
  repositoryId?: string
  repositoryName?: string
  /** Receipts written before multi-Bot imports hold one `botId`. */
  botId?: string
  bots?: { folder: string; botId: string }[]
  pausedRoutinesCreated?: number
}

/** Read this workspace's receipt. Copies of one configuration share a fingerprint, so receipts
 * are kept per path. Older receipts have no path and count only for their own repository. */
function readReceipt(
  s: Services,
  receiptKey: string,
  plan: WorkspaceMigrationPlan,
): MigrationReceipt | undefined {
  const read = (id: string) => {
    const row = s.db.prepare('SELECT value FROM documents WHERE id = ?').pluck().get(id) as
      | string
      | undefined
    if (!row) return undefined
    try {
      return JSON.parse(row) as MigrationReceipt
    } catch {
      // Corrupt receipt: import again.
      return undefined
    }
  }
  const saved = read(receiptKey)
  if (saved) return saved
  const legacy = read(`workspace-migration:${plan.sourceFingerprint}`)
  if (!legacy?.repositoryId) return legacy
  const repository = s.store.get().repositories.find((repo) => repo.id === legacy.repositoryId)
  if (!repository || !existsSync(repository.path)) return undefined
  const inside = relative(realpathSync(repository.path), realpathSync(plan.sourcePath))
  return inside.split(/[\\/]/)[0] === '..' || isAbsolute(inside) ? undefined : legacy
}

/** Idempotently commit a reviewed Orca / Conductor workspace migration:
 * - Registers existing local Git checkouts in place (preserving worktrees and files untouched)
 * - Imports discovered Bots with skills and strictly paused routines (`enabled: false`)
 * - Never auto-trusts converted `dovo.yaml` scripts (human review stays mandatory)
 * - Persists a migration receipt per fingerprint and path so reruns are idempotent. */
export async function commitWorkspaceMigration(
  s: Services,
  input: {
    directoryPath: string
    source?: WorkspaceMigrationSource
    repositoryName?: string
  },
): Promise<WorkspaceMigrationCommitResult> {
  const { plan, bots } = scanWorkspace(input.directoryPath, input.source)
  for (const bot of bots) requireImportableRoutines(bot.plan)

  let inspected: Pick<Repository, 'path' | 'branch' | 'kind'> | undefined
  if (
    !s.store.get().repositories.some((repo) => repo.path === plan.sourcePath) &&
    (existsSync(join(plan.sourcePath, '.git')) || plan.convertedDovoConfig)
  ) {
    const isGit = await s.git.isRepository(plan.sourcePath).catch(() => false)
    inspected = isGit
      ? await s.git
          .inspect(plan.sourcePath)
          .catch(() => ({ path: plan.sourcePath, branch: 'main' }))
      : { path: plan.sourcePath, branch: '', kind: 'folder' }
  }

  const pathHash = createHash('sha256').update(realpathSync(plan.sourcePath)).digest('hex')
  const receiptKey = `workspace-migration:${plan.sourceFingerprint}:${pathHash}`
  // The project, its Bots and the receipt commit together, so a failure leaves nothing to clean up.
  return s.store.transaction(() => {
    const receipt = readReceipt(s, receiptKey, plan)
    const workspace = s.store.get()
    const savedBots = new Map(
      receipt?.bots?.map((bot) => [bot.folder, bot.botId]) ??
        (receipt?.botId && bots[0] ? [[bots[0].folder, receipt.botId]] : []),
    )
    const presentBotId = (folder: string) => {
      const botId = savedBots.get(folder)
      return workspace.tasks.some((task) => task.id === botId) ? botId : undefined
    }
    if (
      receipt &&
      (!receipt.repositoryId ||
        workspace.repositories.some((repo) => repo.id === receipt.repositoryId)) &&
      bots.every((bot) => presentBotId(bot.folder))
    ) {
      const botIds = bots.map((bot) => presentBotId(bot.folder)!)
      return {
        plan,
        alreadyImported: true,
        ...(receipt.repositoryId ? { repositoryId: receipt.repositoryId } : {}),
        ...(receipt.repositoryName ? { repositoryName: receipt.repositoryName } : {}),
        ...(botIds[0] ? { botId: botIds[0] } : {}),
        botIds,
        pausedRoutinesCreated: receipt.pausedRoutinesCreated ?? 0,
        scriptsUntrustedUntilReviewed: plan.scriptsUntrustedUntilReviewed,
      }
    }

    let repository = workspace.repositories.find(
      (repo) => repo.path === plan.sourcePath || repo.path === inspected?.path,
    )
    if (!repository && inspected) {
      const created: Repository = {
        id: randomUUID(),
        name: (
          input.repositoryName?.trim() ||
          basename(plan.sourcePath) ||
          'Imported workspace'
        ).slice(0, 120),
        path: inspected.path,
        branch: inspected.branch,
        ...(inspected.kind ? { kind: inspected.kind } : {}),
      }
      s.store.update((ws) => ({ ...ws, repositories: [...ws.repositories, created] }))
      repository = created
    }

    let pausedRoutinesCreated = 0
    const importedBots = bots.map(({ folder, plan: botPlan }) => {
      const present = presentBotId(folder)
      if (present) return { folder, botId: present }
      const botId = createImportedBot(s, botPlan, repository?.id ?? SCRATCH_PROJECT_ID)
      pausedRoutinesCreated += importBotRoutines(s, botId, botPlan)
      return { folder, botId }
    })
    const botIds = importedBots.map((bot) => bot.botId)
    const saved = {
      ...(repository ? { repositoryId: repository.id, repositoryName: repository.name } : {}),
      ...(botIds[0] ? { botId: botIds[0] } : {}),
    }
    s.db.prepare('INSERT OR REPLACE INTO documents (id, value) VALUES (?, ?)').run(
      receiptKey,
      JSON.stringify({
        ...saved,
        bots: importedBots,
        pausedRoutinesCreated,
        committedAt: new Date().toISOString(),
      }),
    )
    s.activity.add('workspace', plan.sourcePath, `Migrated ${plan.source} workspace`, {
      repositoryId: repository?.id,
      botIds,
      pausedRoutinesCreated,
      scriptsUntrustedUntilReviewed: plan.scriptsUntrustedUntilReviewed,
    })
    s.store.bumpRevision()
    return {
      plan,
      alreadyImported: false,
      ...saved,
      botIds,
      pausedRoutinesCreated,
      scriptsUntrustedUntilReviewed: plan.scriptsUntrustedUntilReviewed,
    }
  })
}

function createImportedBot(s: Services, plan: BotImportPlan, repositoryId: string): string {
  const id = randomUUID()
  const now = new Date().toISOString()
  s.store.patch(
    {
      collection: 'tasks',
      id,
      create: {
        id,
        title: plan.suggestedName.slice(0, 200),
        repositoryId,
        agentId: s.store.get().agents[0]?.id ?? '',
        status: 'draft',
        createdAt: now,
        messages: [],
        files: [],
        draft: '',
        example: false,
      },
      changes: {},
    },
    {
      bot: {
        role: plan.suggestedRole,
        responsibilities: plan.suggestedResponsibilities,
        state: 'active',
        revision: randomUUID(),
        createdAt: now,
        updatedAt: now,
        resources: importedBotResources(plan),
      },
    },
  )
  return id
}
