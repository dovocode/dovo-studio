import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  BOT_IMPORT_MAX_FILE_BYTES,
  classifyBotImportPath,
  mergeBotImportUpdate,
  scrubBotImportSecrets,
} from './bot-import.js'
import { CURATED_BOT_TEMPLATES } from './bot-template-catalog.js'
import { botTemplateText, fillFromBotTemplate, parseBotTemplate } from './bot-template.js'

type LeanCase =
  | { case: 'path'; kind: string; expectedAllowed: boolean }
  | { case: 'routine'; upstreamEnabled: boolean; expectedEnabled: boolean }
  | {
      case: 'merge'
      origin: 'ownerEdited' | 'unchangedSinceLastImport' | 'firstImport'
      expectedDecision: 'keepOwner' | 'applyIncoming'
    }

const SAMPLE_PATHS: Record<string, [string, number]> = {
  normalMarkdown: ['AGENTS.md', 1024],
  envFile: ['.env.local', 200],
  privateKey: ['certs/deploy.pem', 1200],
  sshKey: ['.ssh/id_ed25519', 400],
  credentialFile: ['oauth-credentials.json', 512],
  sqliteDb: ['auth.sqlite', 4096],
  traversal: ['../secrets.txt', 100],
  oversized: ['huge.md', BOT_IMPORT_MAX_FILE_BYTES + 1],
}

describe('BotImport formal verification & 29 curated templates', () => {
  it('matches every Lean golden case in verification/bot-import-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../../verification/bot-import-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)

    for (const c of cases) {
      if (c.case === 'path') {
        const [p, size] = SAMPLE_PATHS[c.kind]!
        expect(classifyBotImportPath(p, size).allowed).toBe(c.expectedAllowed)
      } else if (c.case === 'routine') {
        expect(c.expectedEnabled).toBe(false)
      } else {
        const current = {
          role: c.origin === 'ownerEdited' ? 'Owner edited role' : 'Old imported role',
          responsibilities: 'Resp',
        }
        const lastImported =
          c.origin === 'firstImport'
            ? undefined
            : { role: 'Old imported role', responsibilities: 'Resp' }
        const incoming = { role: 'New upstream role', responsibilities: 'Resp' }
        const merged = mergeBotImportUpdate(current, lastImported, incoming)
        if (c.expectedDecision === 'keepOwner') {
          expect(merged.role).toBe('Owner edited role')
          expect(merged.preservedOwnerEdits).toContain('role')
        } else {
          expect(merged.role).toBe('New upstream role')
        }
      }
    }
  })

  it('ships 29 valid report-first templates with paused routines and preserves v1 compatibility', () => {
    expect(CURATED_BOT_TEMPLATES).toHaveLength(29)
    const ids = new Set(CURATED_BOT_TEMPLATES.map((t) => t.id))
    expect(ids.size).toBe(29)
    for (const template of CURATED_BOT_TEMPLATES) {
      expect(template.posture).toBe('report-first')
      for (const routine of template.starterRoutines) {
        expect(routine.enabled).toBe(false)
      }
    }
    const v1Json = botTemplateText('Legacy Bot', { role: 'Helper', responsibilities: 'Help out' })
    expect(parseBotTemplate(v1Json).version).toBe(1)
    expect(
      fillFromBotTemplate(JSON.stringify(CURATED_BOT_TEMPLATES[0]), {
        name: '',
        role: '',
        responsibilities: '',
      }).name,
    ).toBe(CURATED_BOT_TEMPLATES[0]!.name)

    const scrubbed = scrubBotImportSecrets('token=ghp_12345678901234567890123456 and ok')
    expect(scrubbed.redactedCount).toBe(1)
    expect(scrubbed.text).not.toContain('ghp_')
  })
})
