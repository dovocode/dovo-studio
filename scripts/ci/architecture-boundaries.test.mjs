import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'

const root = new URL('../../', import.meta.url).pathname

function walkSourceFiles(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === 'generated') continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) walkSourceFiles(full, files)
    else if (/\.(?:ts|tsx|mts|mjs)$/.test(entry) && !/\.test\./.test(entry)) files.push(full)
  }
  return files
}

function importsIn(source) {
  const specs = []
  for (const match of source.matchAll(
    /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'"\n]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  ))
    specs.push(match[1])
  for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) specs.push(match[1])
  return specs
}

test('packages/protocol stays free of runtime, React, Electron, and Node filesystem/SQLite imports', () => {
  const forbidden = [
    /^react(?:$|\/)/,
    /^react-dom(?:$|\/)/,
    /^react-native(?:$|\/)/,
    /^electron(?:$|\/)/,
    /^@dovo\/runtime(?:$|\/)/,
    /^@dovo\/studio-core(?:$|\/)/,
    /^@dovo\/studio-ui(?:$|\/)/,
    /^@dovo\/studio-shell(?:$|\/)/,
    /^@dovo\/extension-/,
    /^better-sqlite3$/,
    /^node:fs(?:$|\/)/,
  ]
  const violations = []
  for (const file of walkSourceFiles(join(root, 'packages/protocol/src'))) {
    const rel = relative(root, file)
    const specs = importsIn(readFileSync(file, 'utf8'))
    for (const spec of specs) {
      if (rel.startsWith('packages/protocol/src/node/') && /^node:fs(?:$|\/)/.test(spec)) continue
      if (forbidden.some((rule) => rule.test(spec))) violations.push(`${rel} -> ${spec}`)
    }
  }
  assert.deepEqual(violations, [])
})

test('client packages never import @dovo/runtime', () => {
  const clientDirs = [
    'packages/studio-core/src',
    'packages/studio-ui/src',
    'packages/studio-shell/src',
    'packages/extension-tasks/src',
    'packages/extension-scm/src',
    'packages/extension-agents/src',
    'packages/extension-jobs/src',
    'packages/extension-runtime/src',
    'apps/web/src',
    'apps/mobile/src',
  ]
  const violations = []
  for (const dir of clientDirs) {
    for (const file of walkSourceFiles(join(root, dir))) {
      for (const spec of importsIn(readFileSync(file, 'utf8')))
        if (/^@dovo\/runtime(?:$|\/)/.test(spec))
          violations.push(`${relative(root, file)} -> ${spec}`)
    }
  }
  assert.deepEqual(violations, [])
})

test('packages never reach into another package private src/ via relative imports', () => {
  const packageDirs = readdirSync(join(root, 'packages')).map((name) =>
    join(root, 'packages', name, 'src'),
  )
  const violations = []
  for (const dir of packageDirs) {
    let exists = false
    try {
      exists = statSync(dir).isDirectory()
    } catch {
      exists = false
    }
    if (!exists) continue
    for (const file of walkSourceFiles(dir)) {
      for (const spec of importsIn(readFileSync(file, 'utf8')))
        if (spec.startsWith('..') && /(?:^|\/)packages\/[^/]+\/src(?:\/|$)/.test(spec))
          violations.push(`${relative(root, file)} -> ${spec}`)
    }
  }
  assert.deepEqual(violations, [])
})

test('browser verification scripts use Playwright managed Chromium instead of system browser paths', () => {
  const scriptsDir = join(root, 'scripts')
  const violations = []
  for (const entry of readdirSync(scriptsDir)) {
    if (!/^check-.*-browser\.mjs$/.test(entry)) continue
    const source = readFileSync(join(scriptsDir, entry), 'utf8')
    if (
      /executablePath\s*:\s*['"](?:\/usr\/bin\/|\/Applications\/|C:\\\\Program Files)/.test(source)
    )
      violations.push(`scripts/${entry}`)
  }
  assert.deepEqual(violations, [])
})
