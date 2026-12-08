import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import {
  botImportPlanSchema,
  classifyBotImportPath,
  decode,
  scrubBotImportSecrets,
  type BotImportItem,
  type BotImportPlan,
  type BotImportRefusal,
  type BotImportSourceKind,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'

const MAX_SCAN_FILES = 200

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
export function scanLocalBotImport(directoryPath: string): BotImportPlan {
  const root = resolve(directoryPath)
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
      if (lowerName === 'bot.json' || lowerName === 'openbot.json') {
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
      } else if (
        lowerName === 'agents.md' ||
        lowerName === 'claude.md' ||
        lowerName === 'role.md' ||
        lowerName === 'instructions.md'
      ) {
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
        const skillName =
          entry.name
            .replace(/\.md$/i, '')
            .replace(/[^A-Za-z0-9_-]+/g, '-')
            .slice(0, 80) || 'imported-skill'
        skills.push({
          name: skillName,
          description: `Imported from ${rel}`,
          content: text.slice(0, 16000),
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
