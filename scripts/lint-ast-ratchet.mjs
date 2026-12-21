import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'

/**
 * Strictly-shrinking structural AST lint ratchet powered by bundled `@ast-grep/napi`.
 * Loads `tools/lint-rules/sgconfig.yml` + `rules/*.yml` directly in Node (no global
 * `ast-grep` CLI binary required on PATH) and compares per-rule match counts against
 * `tools/lint-rules/ratchet.txt`. Any count above the ratchet fails CI.
 */

const SCAN_DIRS = [
  'apps/desktop/electron',
  'packages/extension-tasks/src/browser',
  'packages/studio-core/src',
]

const LANGUAGE_EXTENSIONS = {
  TypeScript: ['.ts', '.mts', '.cts'],
  Tsx: ['.tsx'],
  JavaScript: ['.js', '.mjs', '.cjs'],
  Jsx: ['.jsx'],
}

function loadAstGrepToolchain(repoRoot) {
  const runtimeRequire = createRequire(join(repoRoot, 'packages/runtime/package.json'))
  const astGrep = runtimeRequire('@ast-grep/napi')
  const yaml = runtimeRequire('yaml')
  return { astGrep, yaml }
}

function compileGlob(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.*/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}

function walkSourceFiles(dir, out = []) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
      continue
    }
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkSourceFiles(full, out)
    } else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

export function loadAstRules(repoRoot = process.cwd()) {
  const { yaml } = loadAstGrepToolchain(repoRoot)
  const configPath = join(repoRoot, 'tools/lint-rules/sgconfig.yml')
  const configDir = dirname(configPath)
  const config = yaml.parse(readFileSync(configPath, 'utf8')) ?? {}
  const ruleDirs = Array.isArray(config.ruleDirs) ? config.ruleDirs : ['rules']
  const rules = []
  for (const relDir of ruleDirs) {
    const absDir = join(configDir, relDir)
    const files = readdirSync(absDir)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort((a, b) => a.localeCompare(b))
    for (const name of files) {
      const parsed = yaml.parse(readFileSync(join(absDir, name), 'utf8'))
      if (!parsed || typeof parsed.id !== 'string' || !parsed.rule) continue
      rules.push({
        id: parsed.id,
        language: parsed.language ?? 'TypeScript',
        files: Array.isArray(parsed.files) ? parsed.files.map(compileGlob) : null,
        ignores: Array.isArray(parsed.ignores) ? parsed.ignores.map(compileGlob) : null,
        rule: parsed.rule,
      })
    }
  }
  return rules
}

function resolveLang(astGrep, language) {
  switch (language) {
    case 'TypeScript':
      return astGrep.Lang.TypeScript
    case 'Tsx':
      return astGrep.Lang.Tsx
    case 'JavaScript':
    case 'Jsx':
      return astGrep.Lang.JavaScript
    default:
      throw new Error(`Unsupported ast-grep rule language: ${language}`)
  }
}

export function scanAstSource(relPath, source, rules, repoRoot = process.cwd()) {
  const { astGrep } = loadAstGrepToolchain(repoRoot)
  const normalizedPath = relPath.replace(/\\/g, '/')
  const counts = new Map()
  const parsedByLang = new Map()

  for (const ruleDoc of rules) {
    const exts = LANGUAGE_EXTENSIONS[ruleDoc.language] ?? ['.ts']
    if (!exts.some((ext) => normalizedPath.endsWith(ext))) continue
    if (ruleDoc.files && !ruleDoc.files.some((re) => re.test(normalizedPath))) continue
    if (ruleDoc.ignores && ruleDoc.ignores.some((re) => re.test(normalizedPath))) continue

    let root = parsedByLang.get(ruleDoc.language)
    if (!root) {
      root = astGrep.parse(resolveLang(astGrep, ruleDoc.language), source).root()
      parsedByLang.set(ruleDoc.language, root)
    }
    const hits = root.findAll({ rule: ruleDoc.rule })
    if (hits.length > 0) {
      counts.set(ruleDoc.id, (counts.get(ruleDoc.id) ?? 0) + hits.length)
    }
  }
  return counts
}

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
  const rules = loadAstRules(repoRoot)
  const counts = new Map()

  for (const dir of SCAN_DIRS) {
    const absDir = join(repoRoot, dir)
    try {
      if (!statSync(absDir).isDirectory()) continue
    } catch {
      continue
    }
    for (const file of walkSourceFiles(absDir)) {
      // Ignore test files when ratcheting production source files.
      if (/\.test\.(ts|tsx)$/.test(file)) continue
      const rel = relative(repoRoot, file).replace(/\\/g, '/')
      const fileCounts = scanAstSource(rel, readFileSync(file, 'utf8'), rules, repoRoot)
      for (const [ruleId, hitCount] of fileCounts.entries()) {
        counts.set(ruleId, (counts.get(ruleId) ?? 0) + hitCount)
      }
    }
  }
  return counts
}

export function checkAstRatchet(repoRoot = process.cwd()) {
  const ratchetPath = join(repoRoot, 'tools/lint-rules/ratchet.txt')
  const ceilings = parseRatchetFile(readFileSync(ratchetPath, 'utf8'))
  const actual = scanAstRatchet(repoRoot)
  const violations = []
  const allRules = new Set([...ceilings.keys(), ...actual.keys()])
  for (const ruleId of [...allRules].sort((a, b) => a.localeCompare(b))) {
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
