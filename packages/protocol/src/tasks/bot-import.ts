import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { botTemplateStarterRoutineSchema, botTemplateStarterSkillSchema } from './bot-template.js'

export const BOT_IMPORT_MAX_FILE_BYTES = 1024 * 1024 // 1 MiB

export const botImportSourceKindSchema = Schema.Literals([
  'orca',
  'openbot',
  'claude-dir',
  'codex-dir',
  'markdown-folder',
])
export type BotImportSourceKind = Schema.Schema.Type<typeof botImportSourceKindSchema>

export const botImportItemSchema = mutableStruct({
  kind: Schema.Literals(['identity', 'skill', 'routine', 'memory-note', 'file']),
  label: maxValue(minValue(Schema.String, 1), 240),
  detail: maxValue(Schema.String, 1000),
  sourcePath: Schema.optional(maxValue(Schema.String, 500)),
})
export type BotImportItem = Schema.Schema.Type<typeof botImportItemSchema>

export const botImportRefusalSchema = mutableStruct({
  sourcePath: maxValue(minValue(Schema.String, 1), 500),
  reason: maxValue(minValue(Schema.String, 1), 300),
})
export type BotImportRefusal = Schema.Schema.Type<typeof botImportRefusalSchema>

export const botImportPlanSchema = mutableStruct({
  sourceKind: botImportSourceKindSchema,
  sourcePath: maxValue(minValue(Schema.String, 1), 1000),
  sourceFingerprint: maxValue(minValue(Schema.String, 1), 128),
  suggestedName: maxValue(minValue(Schema.String, 1), 200),
  suggestedRole: maxValue(minValue(Schema.String, 1), 120),
  suggestedResponsibilities: maxValue(Schema.String, 8000),
  skills: maxValue(mutableArray(botTemplateStarterSkillSchema), 20),
  /** Every imported routine starts paused (`enabled: false`) to prevent double-firing. */
  routines: maxValue(mutableArray(botTemplateStarterRoutineSchema), 20),
  comesOver: maxValue(mutableArray(botImportItemSchema), 100),
  changes: maxValue(mutableArray(botImportItemSchema), 100),
  staysBehind: maxValue(mutableArray(botImportRefusalSchema), 200),
})
export type BotImportPlan = Schema.Schema.Type<typeof botImportPlanSchema>

const SECRET_FILE_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /(?:^|\/)\.env(?:\.|$)/i,
    reason: 'Environment file (.env) blocked by secret refusal policy.',
  },
  { pattern: /\.(?:pem|key|p12|pfx|jks|kdbx)$/i, reason: 'Private key or keystore file blocked.' },
  { pattern: /(?:^|\/)id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?$/i, reason: 'SSH key file blocked.' },
  {
    pattern: /(?:^|\/)(?:credentials|secrets?|tokens?|auth|oauth|session|cookies?)(?:[-_.].*)?$/i,
    reason: 'Credential, token, or session file blocked.',
  },
  { pattern: /\.(?:sqlite|sqlite3|db|db-wal|db-shm)$/i, reason: 'Local SQLite database blocked.' },
  { pattern: /keychain/i, reason: 'Keychain file blocked.' },
  { pattern: /(?:^|\/)\.git(?:\/|$)/i, reason: 'Git internal metadata excluded.' },
  { pattern: /(?:^|\/)node_modules(?:\/|$)/i, reason: 'Dependencies directory excluded.' },
]

/** Hard runtime refusal gate for Bot Import. Mirrors `BotImport.classifyPath` in Lean 4. */
export function classifyBotImportPath(
  relativePath: string,
  sizeBytes: number,
): { allowed: true } | { allowed: false; reason: string } {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (normalized.split('/').includes('..')) {
    return { allowed: false, reason: 'Path traversal outside source directory blocked.' }
  }
  if (sizeBytes > BOT_IMPORT_MAX_FILE_BYTES) {
    return { allowed: false, reason: 'File exceeds the 1 MiB import limit.' }
  }
  for (const rule of SECRET_FILE_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return { allowed: false, reason: rule.reason }
    }
  }
  return { allowed: true }
}

const SECRET_CONTENT_PATTERNS: readonly RegExp[] = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bxapp-[0-9]+-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
]

/** Secondary defense-in-depth redaction for accidentally pasted tokens inside Markdown/JSON. */
export function scrubBotImportSecrets(content: string): { text: string; redactedCount: number } {
  let text = content
  let redactedCount = 0
  for (const pattern of SECRET_CONTENT_PATTERNS) {
    text = text.replace(pattern, () => {
      redactedCount++
      return '[REDACTED_SECRET]'
    })
  }
  return { text, redactedCount }
}

export interface BotImportMergeResult {
  role: string
  responsibilities: string
  preservedOwnerEdits: string[]
  updatedFields: string[]
}

/** Incremental update from source: preserves fields the owner edited in Dovo since the previous import.
 * Mirrors `BotImport.mergeField` in Lean 4. */
export function mergeBotImportUpdate(
  current: { role: string; responsibilities: string },
  lastImported: { role: string; responsibilities: string } | undefined,
  incoming: { role: string; responsibilities: string },
): BotImportMergeResult {
  const preservedOwnerEdits: string[] = []
  const updatedFields: string[] = []

  const roleEditedByOwner = lastImported !== undefined && current.role !== lastImported.role
  const respEditedByOwner =
    lastImported !== undefined && current.responsibilities !== lastImported.responsibilities

  const role = roleEditedByOwner ? current.role : incoming.role
  if (roleEditedByOwner) preservedOwnerEdits.push('role')
  else if (incoming.role !== current.role) updatedFields.push('role')

  const responsibilities = respEditedByOwner ? current.responsibilities : incoming.responsibilities
  if (respEditedByOwner) preservedOwnerEdits.push('responsibilities')
  else if (incoming.responsibilities !== current.responsibilities)
    updatedFields.push('responsibilities')

  return { role, responsibilities, preservedOwnerEdits, updatedFields }
}
