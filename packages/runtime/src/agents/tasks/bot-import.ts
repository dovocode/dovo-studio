import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import {
  botImportPlanSchema,
  BOT_WAKEUP_MAX_PER_BOT,
  classifyBotImportPath,
  decode,
  emptyBotResources,
  resolveWakeupTime,
  scrubBotImportSecrets,
  type BotImportItem,
  type BotImportPlan,
  type BotImportRefusal,
  type BotImportSourceKind,
  type BotResources,
} from '@dovo/protocol'
import { errorMessage, HttpError } from '../../errors.js'
import type { BotWakeups } from '../../jobs/bot-wakeups.js'

const MAX_SCAN_FILES = 200
/** Matches the per-Bot skill size limit in `botResourcesSchema`. */
const MAX_SKILL_CHARS = 200_000
const BOT_MANIFESTS = new Set(['bot.json', 'openbot.json'])
const BOT_INSTRUCTIONS = new Set(['agents.md', 'claude.md', 'role.md', 'instructions.md'])

/** The skills an imported Bot starts with. */
export function importedBotResources(plan: Pick<BotImportPlan, 'skills'>): BotResources {
  return {
    ...emptyBotResources(),
    skills: plan.skills.map((skill) => ({ ...skill, enabled: true })),
  }
}

const routineWakeup = (routine: BotImportPlan['routines'][number]) => ({
  label: routine.name.slice(0, 100),
  prompt: routine.objective,
  kind: 'recurring' as const,
  schedule: routine.schedule,
  timezone: 'UTC',
  enabled: false,
})

/** Reject unusable schedules before anything is saved, so a failed import leaves nothing behind. */
export function requireImportableRoutines(plan: Pick<BotImportPlan, 'suggestedName' | 'routines'>) {
  for (const routine of plan.routines) {
    try {
      resolveWakeupTime(routineWakeup(routine))
    } catch (error) {
      throw new HttpError(
        400,
        `Routine "${routine.name}" of Bot "${plan.suggestedName}" has an invalid schedule "${routine.schedule}": ${errorMessage(error)} Correct it in the source folder, then import again.`,
      )
    }
  }
}

/** Create paused wake-ups for routines the Bot does not have yet, up to its wake-up limit. */
export function importBotRoutines(
  s: { botWakeups: Pick<BotWakeups, 'list' | 'upsert'> },
  botId: string,
  plan: Pick<BotImportPlan, 'routines'>,
): number {
  const existing = s.botWakeups.list(botId)
  const labels = new Set(existing.map((wakeup) => wakeup.label))
  const added = plan.routines
    .map(routineWakeup)
    .filter((wakeup) => !labels.has(wakeup.label))
    .slice(0, BOT_WAKEUP_MAX_PER_BOT - existing.length)
  for (const wakeup of added) s.botWakeups.upsert(botId, wakeup, 'human')
  return added.length
}

/** Skill files are often all named SKILL.md, so their folder names them. */
function skillNameFor(rel: string, taken: ReadonlySet<string>): string {
  const segments = rel.replace(/\.md$/i, '').split('/')
  const file = segments.at(-1)!
  const source = file.toLowerCase() === 'skill' && segments.length > 1 ? segments.at(-2)! : file
  const base =
    source
      .replace(/[^A-Za-z0-9_-]+/g, '-')
      .replace(/^[^A-Za-z0-9]+/, '')
      .slice(0, 76) || 'imported-skill'
  let name = base
  for (let suffix = 2; taken.has(name); suffix++) name = `${base}-${suffix}`
  return name
}

/** Find independent Bot folders below a `bots/` directory. A Bot's own subfolders belong to it. */
export function findBotFolders(botsDir: string): string[] {
  const filesIn = (dir: string) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name.toLowerCase())
  // Next to a root manifest, a folder with only instructions is documentation of that Bot.
  const rootIsBot = filesIn(botsDir).some((name) => BOT_MANIFESTS.has(name))
  const isBot = (dir: string) =>
    filesIn(dir).some(
      (name) => BOT_MANIFESTS.has(name) || (!rootIsBot && BOT_INSTRUCTIONS.has(name)),
    )
  const visit = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          classifyBotImportPath(`${relative(botsDir, join(dir, entry.name))}/`, 0).allowed,
      )
      .map((entry) => join(dir, entry.name))
      .sort()
      .flatMap((folder) => (isBot(folder) ? [folder] : visit(folder)))
  const folders = visit(botsDir)
  return rootIsBot ? [botsDir, ...folders] : folders
}

function detectSourceKind(dir: string, files: readonly string[]): BotImportSourceKind {
  const lower = new Set(files.map((f) => f.toLowerCase()))
  if (lower.has('orca.yaml') || lower.has('bot.json') || lower.has('automations.json'))
    return 'orca'
  if (lower.has('openbot.json') || lower.has('openbot.yaml')) return 'openbot'
  if (lower.has('claude.md') || dir.toLowerCase().includes('.claude')) return 'claude-dir'
  if (lower.has('agents.md') || dir.toLowerCase().includes('.codex')) return 'codex-dir'
  return 'markdown-folder'
}

/** Scan a user-selected local directory and produce a 3-bucket safe Bot Import plan.
 * Strictly refuses private keys, .env, keychains, credential JSONs, and SQLite DBs. */
export function scanLocalBotImport(
  directoryPath: string,
  options: { excludeFolders?: readonly string[] } = {},
): BotImportPlan {
  const root = resolve(directoryPath)
  const excluded = new Set(options.excludeFolders)
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new HttpError(400, 'Choose an existing local folder to scan for Bot import.')
  }

  const comesOver: BotImportItem[] = []
  const changes: BotImportItem[] = []
  const staysBehind: BotImportRefusal[] = []
  const skills: BotImportPlan['skills'] = []
  const routines: BotImportPlan['routines'] = []
  const discoveredRelPaths: string[] = []
  const hash = createHash('sha256')

  let suggestedName = basename(root) || 'Imported Bot'
  let suggestedRole = 'Imported persistent assistant'
  const responsibilityParts: string[] = []

  const walk = (dir: string) => {
    if (discoveredRelPaths.length >= MAX_SCAN_FILES) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (discoveredRelPaths.length >= MAX_SCAN_FILES) break
      const full = join(dir, entry.name)
      const rel = relative(root, full).replace(/\\/g, '/')
      if (excluded.has(full)) continue
      if (entry.isSymbolicLink()) {
        staysBehind.push({ sourcePath: rel, reason: 'Symbolic links are skipped during import.' })
        continue
      }
      if (entry.isDirectory()) {
        const dirCheck = classifyBotImportPath(rel + '/', 0)
        if (!dirCheck.allowed) {
          staysBehind.push({ sourcePath: rel, reason: dirCheck.reason })
          continue
        }
        walk(full)
        continue
      }
      if (!entry.isFile()) continue
      discoveredRelPaths.push(rel)
      const size = statSync(full).size
      const check = classifyBotImportPath(rel, size)
      if (!check.allowed) {
        staysBehind.push({ sourcePath: rel, reason: check.reason })
        continue
      }

      if (!/\.(?:md|txt|json|ya?ml)$/i.test(entry.name)) {
        staysBehind.push({ sourcePath: rel, reason: 'Binary or unsupported file type skipped.' })
        continue
      }

      const raw = readFileSync(full, 'utf8')
      const { text, redactedCount } = scrubBotImportSecrets(raw)
      hash.update(`${rel}\0${text}\n`)
      if (redactedCount > 0) {
        changes.push({
          kind: 'file',
          label: `Redacted ${redactedCount} secret-like token(s) in ${rel}`,
          detail: 'Matched secret patterns were replaced with [REDACTED_SECRET] before import.',
          sourcePath: rel,
        })
      }

      const lowerName = entry.name.toLowerCase()
      if (BOT_MANIFESTS.has(lowerName)) {
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>
          if (typeof parsed.name === 'string' && parsed.name.trim())
            suggestedName = parsed.name.trim().slice(0, 200)
          if (typeof parsed.role === 'string' && parsed.role.trim())
            suggestedRole = parsed.role.trim().slice(0, 120)
          if (typeof parsed.responsibilities === 'string' && parsed.responsibilities.trim()) {
            responsibilityParts.push(parsed.responsibilities.trim())
          }
          const rawSchedules = [
            ...(Array.isArray(parsed.automations) ? parsed.automations : []),
            ...(Array.isArray(parsed.routines) ? parsed.routines : []),
          ]
          if (rawSchedules.length > 0) {
            for (const auto of rawSchedules) {
              if (!auto || typeof auto !== 'object') continue
              const rec = auto as Record<string, unknown>
              const rName =
                typeof rec.name === 'string' && rec.name.trim()
                  ? rec.name.trim().slice(0, 120)
                  : 'Imported routine'
              const rSched =
                typeof rec.schedule === 'string' && rec.schedule.trim()
                  ? rec.schedule.trim().slice(0, 120)
                  : '0 9 * * 1-5'
              const rObj =
                typeof rec.prompt === 'string'
                  ? rec.prompt
                  : typeof rec.objective === 'string'
                    ? rec.objective
                    : ''
              if (rObj.trim() && routines.length < 20) {
                routines.push({
                  name: rName,
                  schedule: rSched,
                  objective: rObj.trim().slice(0, 4000),
                  enabled: false,
                })
                changes.push({
                  kind: 'routine',
                  label: `${rName} imported paused`,
                  detail:
                    'Imported schedules always start disabled so they do not double-fire alongside the source app.',
                  sourcePath: rel,
                })
              }
            }
          }
          comesOver.push({
            kind: 'identity',
            label: suggestedName,
            detail: suggestedRole,
            sourcePath: rel,
          })
        } catch {
          staysBehind.push({ sourcePath: rel, reason: 'Invalid JSON syntax.' })
        }
      } else if (BOT_INSTRUCTIONS.has(lowerName)) {
        responsibilityParts.push(text.trim())
        comesOver.push({
          kind: 'identity',
          label: rel,
          detail: 'Imported as standing Bot responsibilities.',
          sourcePath: rel,
        })
      } else if (
        rel.toLowerCase().includes('skill') &&
        lowerName.endsWith('.md') &&
        skills.length < 20
      ) {
        const content = text.trim().slice(0, 16000)
        if (!content) {
          staysBehind.push({ sourcePath: rel, reason: 'Empty skill file skipped.' })
          continue
        }
        if (
          skills.reduce((size, skill) => size + skill.content.length, content.length) >
          MAX_SKILL_CHARS
        ) {
          staysBehind.push({ sourcePath: rel, reason: 'Skills exceed the 200 KB limit for a Bot.' })
          continue
        }
        const skillName = skillNameFor(rel, new Set(skills.map((skill) => skill.name)))
        skills.push({
          name: skillName,
          description: `Imported from ${rel}`.slice(0, 400),
          content,
        })
        comesOver.push({
          kind: 'skill',
          label: skillName,
          detail: `Imported skill from ${rel}`,
          sourcePath: rel,
        })
      } else if (lowerName === 'memory.md') {
        comesOver.push({
          kind: 'memory-note',
          label: 'MEMORY.md notes',
          detail: 'Reviewed and added as Bot memory notes.',
          sourcePath: rel,
        })
      }
    }
  }

  walk(root)
  const sourceKind = detectSourceKind(root, discoveredRelPaths)
  const suggestedResponsibilities =
    responsibilityParts.join('\n\n').slice(0, 8000) ||
    'Report first before taking mutating actions. Keep deliverables tracked in Bot Home.'

  return decode(botImportPlanSchema, {
    sourceKind,
    sourcePath: root,
    sourceFingerprint: hash.digest('hex'),
    suggestedName,
    suggestedRole,
    suggestedResponsibilities,
    skills,
    routines,
    comesOver: comesOver.slice(0, 100),
    changes: changes.slice(0, 100),
    staysBehind: staysBehind.slice(0, 200),
  })
}
