import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import {
  classifyBotImportPath,
  decode,
  dovoRepoConfigSchema,
  hasExecutableRepoScripts,
  SCRATCH_PROJECT_ID,
  validateSharedDirectoryPath,
  workspaceMigrationPlanSchema,
  type DovoRepoConfig,
  type Repository,
  type WorkspaceMigrationPlan,
  type WorkspaceMigrationSource,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { parseSimpleDovoYaml } from '../scm/repositories/repo-config-store.js'
import { scanLocalBotImport } from '../agents/tasks/bot-import.js'
import type { Services } from '../services.js'

/** Guided workspace migration scanner for Orca (`orca.yaml`, bots, automations) and Conductor.
 * Hard-refuses credentials/keys/.env/auth DBs, maps `orca.yaml` -> untrusted `dovo.yaml`,
 * imports schedules paused, and links existing Git checkouts in place. */
export function scanWorkspaceMigration(
  directoryPath: string,
  preferredSource?: WorkspaceMigrationSource,
): WorkspaceMigrationPlan {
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
  let pausedRoutinesCount = 0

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

  // Also inspect nested bots/ or root bot.json using Safe Bot Import
  const botScanDir =
    existsSync(join(root, 'bots')) && statSync(join(root, 'bots')).isDirectory()
      ? join(root, 'bots')
      : existsSync(join(root, 'bot.json'))
        ? root
        : undefined
  if (botScanDir) {
    const botPlan = scanLocalBotImport(botScanDir)
    hash.update(botPlan.sourceFingerprint)
    pausedRoutinesCount = botPlan.routines.length
    comesOver.push(`Bot "${botPlan.suggestedName}" (${botPlan.skills.length} skill(s))`)
    if (pausedRoutinesCount > 0) {
      converted.push(`${pausedRoutinesCount} routine(s) imported paused (enabled: false).`)
    }
    for (const refused of botPlan.staysBehind) {
      staysBehind.push({ path: refused.sourcePath, reason: refused.reason })
    }
  }

  return decode(workspaceMigrationPlanSchema, {
    source,
    sourcePath: root,
    sourceFingerprint: hash.digest('hex') || createHash('sha256').update(root).digest('hex'),
    ...(convertedDovoConfig ? { convertedDovoConfig } : {}),
    scriptsUntrustedUntilReviewed: convertedDovoConfig
      ? hasExecutableRepoScripts(convertedDovoConfig)
      : false,
    comesOver: comesOver.slice(0, 100),
    converted: converted.slice(0, 100),
    staysBehind: staysBehind.slice(0, 200),
    pausedRoutinesCount,
  })
}

export interface WorkspaceMigrationCommitResult {
  plan: WorkspaceMigrationPlan
  alreadyImported: boolean
  repositoryId?: string
  repositoryName?: string
  botId?: string
  pausedRoutinesCreated: number
  scriptsUntrustedUntilReviewed: boolean
}

/** Idempotently commit a reviewed Orca / Conductor workspace migration:
 * - Registers existing local Git checkouts in place (preserving worktrees and files untouched)
 * - Imports discovered Bots with skills and strictly paused routines (`enabled: false`)
 * - Never auto-trusts converted `dovo.yaml` scripts (human review stays mandatory)
 * - Persists a migration receipt keyed by `sourceFingerprint` so reruns are idempotent. */
export async function commitWorkspaceMigration(
  s: Services,
  input: {
    directoryPath: string
    source?: WorkspaceMigrationSource
    repositoryName?: string
  },
): Promise<WorkspaceMigrationCommitResult> {
  const plan = scanWorkspaceMigration(input.directoryPath, input.source)
  const receiptKey = `workspace-migration:${plan.sourceFingerprint}`
  const existingReceiptRow = s.db
    .prepare('SELECT value FROM documents WHERE id = ?')
    .pluck()
    .get(receiptKey) as string | undefined
  if (existingReceiptRow) {
    try {
      const saved = JSON.parse(existingReceiptRow) as {
        repositoryId?: string
        repositoryName?: string
        botId?: string
        pausedRoutinesCreated?: number
      }
      const ws = s.store.get()
      const repoStillPresent =
        !saved.repositoryId || ws.repositories.some((r) => r.id === saved.repositoryId)
      const botStillPresent = !saved.botId || ws.tasks.some((t) => t.id === saved.botId)
      if (repoStillPresent && botStillPresent) {
        return {
          plan,
          alreadyImported: true,
          ...(saved.repositoryId ? { repositoryId: saved.repositoryId } : {}),
          ...(saved.repositoryName ? { repositoryName: saved.repositoryName } : {}),
          ...(saved.botId ? { botId: saved.botId } : {}),
          pausedRoutinesCreated: saved.pausedRoutinesCreated ?? 0,
          scriptsUntrustedUntilReviewed: plan.scriptsUntrustedUntilReviewed,
        }
      }
    } catch {
      // Corrupt legacy receipt: fall through and re-commit cleanly.
    }
  }

  let repositoryId: string | undefined
  let repositoryName: string | undefined
  const existingRepo = s.store.get().repositories.find((r) => r.path === plan.sourcePath)
  if (existingRepo) {
    repositoryId = existingRepo.id
    repositoryName = existingRepo.name
  } else if (existsSync(join(plan.sourcePath, '.git')) || plan.convertedDovoConfig) {
    const isGit = await s.git.isRepository(plan.sourcePath).catch(() => false)
    const inspected = isGit
      ? await s.git.inspect(plan.sourcePath).catch(() => ({
          path: plan.sourcePath,
          branch: 'main',
          kind: undefined,
        }))
      : { path: plan.sourcePath, branch: '', kind: 'folder' as const }
    const repo: Repository = {
      id: randomUUID(),
      name: (
        input.repositoryName?.trim() ||
        basename(plan.sourcePath) ||
        'Imported workspace'
      ).slice(0, 120),
      path: inspected.path,
      branch: inspected.branch,
      ...('kind' in inspected && inspected.kind ? { kind: inspected.kind } : {}),
    }
    s.store.update((ws) => ({
      ...ws,
      repositories: ws.repositories.some((r) => r.path === repo.path)
        ? ws.repositories
        : [...ws.repositories, repo],
    }))
    repositoryId = repo.id
    repositoryName = repo.name
  }

  let botId: string | undefined
  let pausedRoutinesCreated = 0
  const botScanDir =
    existsSync(join(plan.sourcePath, 'bots')) &&
    statSync(join(plan.sourcePath, 'bots')).isDirectory()
      ? join(plan.sourcePath, 'bots')
      : existsSync(join(plan.sourcePath, 'bot.json'))
        ? plan.sourcePath
        : undefined
  if (botScanDir) {
    const botPlan = scanLocalBotImport(botScanDir)
    const now = new Date().toISOString()
    const createdBotId = randomUUID()
    const defaultAgent = s.store.get().agents[0]
    s.store.patch(
      {
        collection: 'tasks',
        id: createdBotId,
        create: {
          id: createdBotId,
          title: botPlan.suggestedName.slice(0, 200),
          repositoryId: repositoryId ?? SCRATCH_PROJECT_ID,
          agentId: defaultAgent?.id ?? '',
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
          role: botPlan.suggestedRole,
          responsibilities: botPlan.suggestedResponsibilities,
          state: 'active',
          revision: randomUUID(),
          createdAt: now,
          updatedAt: now,
          resources: {
            mcpServers: [],
            skills: botPlan.skills.map((skill) => ({
              name: skill.name,
              description: skill.description,
              content: skill.content,
              enabled: true,
            })),
            disabledMcpServers: [],
            disabledSkills: [],
          },
        },
      },
    )
    botId = createdBotId
    for (const routine of botPlan.routines) {
      s.botWakeups.upsert(
        createdBotId,
        {
          label: routine.name.slice(0, 100),
          prompt: routine.objective,
          kind: 'recurring',
          schedule: routine.schedule || '0 9 * * 1-5',
          timezone: 'UTC',
          enabled: false,
        },
        'human',
      )
      pausedRoutinesCreated++
    }
  }

  s.db.prepare('INSERT OR REPLACE INTO documents (id, value) VALUES (?, ?)').run(
    receiptKey,
    JSON.stringify({
      repositoryId,
      repositoryName,
      botId,
      pausedRoutinesCreated,
      committedAt: new Date().toISOString(),
    }),
  )
  s.activity.add('workspace', plan.sourcePath, `Migrated ${plan.source} workspace`, {
    repositoryId,
    botId,
    pausedRoutinesCreated,
    scriptsUntrustedUntilReviewed: plan.scriptsUntrustedUntilReviewed,
  })
  s.store.bumpRevision()

  return {
    plan,
    alreadyImported: false,
    ...(repositoryId ? { repositoryId } : {}),
    ...(repositoryName ? { repositoryName } : {}),
    ...(botId ? { botId } : {}),
    pausedRoutinesCreated,
    scriptsUntrustedUntilReviewed: plan.scriptsUntrustedUntilReviewed,
  }
}
