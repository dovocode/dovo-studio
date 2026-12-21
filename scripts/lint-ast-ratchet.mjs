import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Strictly-shrinking structural AST lint ratchet powered by `ast-grep`.
 * Runs `ast-grep scan` using `tools/lint-rules/sgconfig.yml` and compares per-rule match counts
 * against `tools/lint-rules/ratchet.txt`. Any count above the ratchet fails CI.
 */

const SCAN_DIRS = [
  'apps/desktop/electron',
  'packages/extension-tasks/src/browser',
  'packages/studio-core/src',
]

export function parseRatchetFile(text) {
  const map = new Map()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const [ruleId, rawCount] = line.split(/\s+/)
    const count = Number(rawCount)
    if (ruleId && Number.isInteger(count) && count >= 0) {
      map.set(ruleId, count)
    }
  }
  return map
}

export function scanAstRatchet(repoRoot = process.cwd()) {
  const configPath = join(repoRoot, 'tools/lint-rules/sgconfig.yml')
  const stdout = execFileSync(
    'ast-grep',
    ['scan', '--config', configPath, '--json=compact', ...SCAN_DIRS],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  const matches = stdout.trim() ? JSON.parse(stdout) : []
  const counts = new Map()
  for (const m of matches) {
    // Ignore test files when ratcheting production source files.
    if (/\.test\.(ts|tsx)$/.test(m.file)) continue
    counts.set(m.ruleId, (counts.get(m.ruleId) ?? 0) + 1)
  }
  return counts
}

export function checkAstRatchet(repoRoot = process.cwd()) {
  const ratchetPath = join(repoRoot, 'tools/lint-rules/ratchet.txt')
  const ceilings = parseRatchetFile(readFileSync(ratchetPath, 'utf8'))
  const actual = scanAstRatchet(repoRoot)
  const violations = []
  const allRules = new Set([...ceilings.keys(), ...actual.keys()])
  for (const ruleId of [...allRules].sort()) {
    const got = actual.get(ruleId) ?? 0
    const max = ceilings.get(ruleId) ?? 0
    if (got > max) {
      violations.push({ ruleId, actual: got, ceiling: max })
    }
  }
  return { ceilings, actual, violations }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const update = process.argv.includes('--update')
  const repoRoot = process.cwd()
  if (update) {
    const counts = scanAstRatchet(repoRoot)
    const rules = [
      'no-kill-by-name',
      'unbounded-retained-cache',
      'raw-state-file-write',
      'flex-text-without-min-width',
      'doctor-free-text',
    ]
    const lines = [
      '# Strictly-shrinking ast-grep rule ceilings (ruleId maxAllowedMatches).',
      '# Lower numbers as violations are eliminated; never raise without justification.',
      ...rules.map((r) => `${r} ${counts.get(r) ?? 0}`),
      '',
    ]
    writeFileSync(join(repoRoot, 'tools/lint-rules/ratchet.txt'), lines.join('\n'))
    console.log('Updated tools/lint-rules/ratchet.txt:\n' + lines.join('\n'))
    process.exit(0)
  }
  const { violations, actual } = checkAstRatchet(repoRoot)
  if (violations.length > 0) {
    console.error('AST lint ratchet exceeded:')
    for (const v of violations) {
      console.error(`  ${v.ruleId}: found ${v.actual}, ceiling is ${v.ceiling}`)
    }
    process.exit(1)
  }
  console.log(
    'lint-ast-ratchet: PASS',
    Object.fromEntries([...actual.entries()].sort(([a], [b]) => a.localeCompare(b))),
  )
}
