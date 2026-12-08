import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { scanLocalBotImport } from './bot-import.js'

describe('scanLocalBotImport (hard secret refusal + 3-bucket review)', () => {
  it('imports safe markdown/skills/paused routines while refusing keys, .env, creds, and sqlite DBs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-bot-import-'))
    try {
      mkdirSync(join(dir, 'skills'), { recursive: true })
      writeFileSync(
        join(dir, 'bot.json'),
        JSON.stringify({
          name: 'Release Sheriff',
          role: 'Monitor CI and releases',
          responsibilities: 'Report first before acting.',
          automations: [
            {
              name: 'Morning CI check',
              schedule: '0 9 * * 1-5',
              prompt: 'Check main',
              enabled: true,
            },
          ],
        }),
      )
      writeFileSync(
        join(dir, 'AGENTS.md'),
        'Always summarize root cause. Accidental leak: ghp_12345678901234567890123456',
      )
      writeFileSync(join(dir, 'skills/triage.md'), '# Triage skill\nCheck logs first.')
      writeFileSync(join(dir, '.env'), 'OPENAI_API_KEY=sk-secret-value')
      writeFileSync(join(dir, 'id_ed25519'), '-----BEGIN OPENSSH PRIVATE KEY-----')
      writeFileSync(join(dir, 'oauth-credentials.json'), '{"refresh_token":"secret"}')
      writeFileSync(join(dir, 'auth.sqlite'), 'SQLite format 3')

      const plan = scanLocalBotImport(dir)
      expect(plan.sourceKind).toBe('orca')
      expect(plan.suggestedName).toBe('Release Sheriff')
      expect(plan.skills).toHaveLength(1)
      expect(plan.routines).toHaveLength(1)
      expect(plan.routines[0]!.enabled).toBe(false)
      expect(plan.suggestedResponsibilities).toContain('[REDACTED_SECRET]')
      expect(plan.suggestedResponsibilities).not.toContain('ghp_')

      const refusedPaths = plan.staysBehind.map((item) => item.sourcePath)
      expect(refusedPaths).toContain('.env')
      expect(refusedPaths).toContain('id_ed25519')
      expect(refusedPaths).toContain('oauth-credentials.json')
      expect(refusedPaths).toContain('auth.sqlite')
      expect(plan.changes.some((c) => c.label.includes('paused'))).toBe(true)
      expect(plan.changes.some((c) => c.label.includes('Redacted'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
