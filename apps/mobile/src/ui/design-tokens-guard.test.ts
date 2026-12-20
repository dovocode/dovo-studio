import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { designTokens } from '@dovo/design'
import { mobileRadii, mobileTypeScale } from './design-tokens'

const CONTROLS_DIR = join(import.meta.dirname, 'controls')
const ALLOWED_HEX_FILES = new Set<string>([])

describe('mobile design tokens & hardcoded-color guard (#34)', () => {
  it('derives mobileRadii and mobileTypeScale directly from @dovo/design designTokens', () => {
    expect(mobileRadii.control).toBe(designTokens.radius.control)
    expect(mobileRadii.card).toBe(designTokens.radius.card)
    expect(mobileRadii.touchTarget).toBe(designTokens.touchTarget)
    const scaled = mobileTypeScale(1.25)
    expect(scaled.page.fontSize).toBe(
      Math.round(designTokens.typography.page.size * 1.25 * 10) / 10,
    )
    expect(scaled.row.fontSize).toBe(Math.round(designTokens.typography.row.size * 1.25 * 10) / 10)
  })

  it('prevents new hardcoded hex color literals in apps/mobile/src/ui/controls/', () => {
    const violations: string[] = []
    for (const entry of readdirSync(CONTROLS_DIR)) {
      if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) continue
      if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx') || ALLOWED_HEX_FILES.has(entry))
        continue
      const source = readFileSync(join(CONTROLS_DIR, entry), 'utf8')
      const matches = source.match(/['"]#[0-9a-fA-F]{3,8}['"]/g)
      if (matches?.length) {
        violations.push(`${entry}: ${matches.join(', ')}`)
      }
    }
    expect(violations).toEqual([])
  })
})
